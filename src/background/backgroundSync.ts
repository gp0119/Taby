import { getDirtyToken, onDirtyChanged } from "@/sync/dirtyStorage.ts"
import syncManager, {
  SyncConflictCancelledError,
  SyncConflictResolvedRemoteError,
} from "@/sync/syncManager.ts"
import { getSyncTargetsAsync } from "@/sync/syncProvider.ts"
import {
  DEFAULT_SYNC_INTERVAL_MINUTES,
  SYNC_INTERVAL_MINUTES,
} from "@/utils/constants.ts"
import {
  hasExtensionAlarms,
  hasExtensionLocalStorage,
} from "@/utils/platform.ts"

const BACKGROUND_SYNC_ALARM = "taby-background-sync"
const MIN_ALARM_DELAY_MINUTES = 0.5 // Chrome MV3 alarms 最小延迟 30 秒
// 给前台活跃页面留出 30 秒宽限窗口，避免后台 alarm 与前台 debounce 同时抢锁吞掉冲突弹窗
const FOREGROUND_GRACE_MS = 30 * 1000
const RETRY_ALARM_DELAY_MINUTES = 5

async function getSyncIntervalMs(): Promise<number> {
  if (!hasExtensionLocalStorage()) {
    return DEFAULT_SYNC_INTERVAL_MINUTES * 60 * 1000
  }
  const result = await chrome.storage.local.get(SYNC_INTERVAL_MINUTES)
  const minutes = Number(result[SYNC_INTERVAL_MINUTES])
  const validMinutes =
    Number.isFinite(minutes) && minutes > 0
      ? minutes
      : DEFAULT_SYNC_INTERVAL_MINUTES
  return validMinutes * 60 * 1000
}

async function scheduleBackgroundSyncAlarm(dirtyToken: number) {
  if (!hasExtensionAlarms()) return
  const intervalMs = await getSyncIntervalMs()
  const remainingMs = Math.max(
    0,
    intervalMs + FOREGROUND_GRACE_MS - (Date.now() - dirtyToken),
  )
  const delayInMinutes = Math.max(MIN_ALARM_DELAY_MINUTES, remainingMs / 60_000)
  await chrome.alarms.create(BACKGROUND_SYNC_ALARM, { delayInMinutes })
}

async function scheduleRetryAlarm() {
  if (!hasExtensionAlarms()) return
  const dirtyToken = await getDirtyToken()
  if (dirtyToken === null) return
  const intervalMs = await getSyncIntervalMs()
  const delayInMinutes = Math.max(
    RETRY_ALARM_DELAY_MINUTES,
    intervalMs / 60_000,
  )
  await chrome.alarms.create(BACKGROUND_SYNC_ALARM, { delayInMinutes })
}

async function clearBackgroundSyncAlarm() {
  if (!hasExtensionAlarms()) return
  await chrome.alarms.clear(BACKGROUND_SYNC_ALARM)
}

async function runBackgroundUpload() {
  const dirtyToken = await getDirtyToken()
  if (dirtyToken === null) return

  const intervalMs = await getSyncIntervalMs()
  const elapsed = Date.now() - dirtyToken
  if (elapsed < intervalMs + FOREGROUND_GRACE_MS) {
    await scheduleBackgroundSyncAlarm(dirtyToken)
    return
  }

  const targets = await getSyncTargetsAsync()
  if (!targets.primary.canDownload) return

  try {
    const result = await syncManager.uploadImmediate(false, targets, {
      silent: true,
    })
    // 另一个上下文正持有锁导致本次跳过：若 dirty 仍未清除，补排一次兜底重试
    if (result === undefined) {
      await scheduleRetryAlarm()
    }
  } catch (err) {
    if (
      err instanceof SyncConflictCancelledError ||
      err instanceof SyncConflictResolvedRemoteError
    ) {
      return
    }
    console.error("[background-sync] upload failed:", err)
    await scheduleRetryAlarm()
  }
}

if (hasExtensionAlarms()) {
  onDirtyChanged((newToken) => {
    if (newToken !== null) {
      void scheduleBackgroundSyncAlarm(newToken)
    } else {
      void clearBackgroundSyncAlarm()
    }
  })

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== BACKGROUND_SYNC_ALARM) return
    void runBackgroundUpload()
  })

  // SW 重启时如果还有未上传的 dirty 标记且尚未排期 alarm，补建一个兜底 alarm
  void (async () => {
    const dirtyToken = await getDirtyToken()
    if (dirtyToken === null) return
    const existing = await chrome.alarms.get(BACKGROUND_SYNC_ALARM)
    if (!existing) {
      await scheduleBackgroundSyncAlarm(dirtyToken)
    }
  })()
}
