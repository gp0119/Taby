<template>
  <n-config-provider
    :theme-overrides="themeOverrides"
    :theme="theme === 'dark' ? darkTheme : lightTheme"
    class="h-full"
  >
    <n-loading-bar-provider>
      <n-message-provider>
        <n-dialog-provider>
          <n-modal-provider>
            <layout />
          </n-modal-provider>
        </n-dialog-provider>
      </n-message-provider>
    </n-loading-bar-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import syncManager from "@/sync/syncManager.ts"
import { migrateSyncConfig } from "@/sync/syncProvider.ts"
import { SYNC_CONFIG_STORAGE_KEYS } from "@/sync/syncConfig.ts"
import { migrateLocalSyncStateToExtensionStorage } from "@/sync/syncStateStorage.ts"
import { darkTheme, lightTheme } from "naive-ui"
import { useRefresh } from "@/hooks/useRresh"
import { debounce } from "lodash-es"
import layout from "@/layout/index.vue"
import { useTheme } from "@/hooks/useTheme"
import {
  isWeb,
  hasExtensionAlarms,
  hasExtensionSyncStorage,
} from "@/utils/platform"

const { updateContextMenus } = useRefresh()
const { themeOverrides, theme } = useTheme()

const loading = ref(true)

provide("loading", {
  loading,
  setLoading: (value: boolean) => {
    loading.value = value
  },
})

// 定时器每 30 秒唤醒检查一次，实际网络请求仍由 syncManager 内部的 2 分钟节流控制，
// 避免 2 分钟定时器因请求耗时略大于 0 导致每隔一轮跳过（变成 4 分钟）。
const REMOTE_POLL_INTERVAL_MS = 1000 * 30
let remotePollTimer: ReturnType<typeof setInterval> | null = null

const stopRemotePoll = () => {
  if (remotePollTimer) {
    clearInterval(remotePollTimer)
    remotePollTimer = null
  }
}

const startRemotePoll = () => {
  stopRemotePoll()
  remotePollTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      void syncManager.autoDownload()
    }
  }, REMOTE_POLL_INTERVAL_MS)
}

// 离开至少一分钟再回来时，缩短检查间隔。多个页面共享同一目标的检查时间。
const LONG_ABSENCE_MS = 60_000
const RESUME_CHECK_INTERVAL_MS = 30_000
let hiddenSince = document.hidden ? Date.now() : 0
const handlePageVisible = debounce(
  (minInterval?: number) =>
    syncManager.autoDownload({ resume: true, minInterval }),
  3000,
  { leading: true, trailing: false },
)

const handleVisibilityChange = () => {
  if (document.visibilityState === "visible") {
    const longAbsence =
      hiddenSince > 0 && Date.now() - hiddenSince >= LONG_ABSENCE_MS
    hiddenSince = 0
    handlePageVisible(longAbsence ? RESUME_CHECK_INTERVAL_MS : undefined)
    startRemotePoll()
  } else if (document.visibilityState === "hidden") {
    hiddenSince = Date.now()
    stopRemotePoll()
    void syncManager.flushDirtySilently({
      respectInterval: !isWeb && hasExtensionAlarms(),
    })
  }
}

const removeListener = () => {
  stopRemotePoll()
  handlePageVisible.cancel()
  document.removeEventListener("visibilitychange", handleVisibilityChange)
  window.removeEventListener("beforeunload", removeListener)
}

const hydrateSyncConfig = async () => {
  if (hasExtensionSyncStorage()) {
    const result = await chrome.storage.sync.get([...SYNC_CONFIG_STORAGE_KEYS])
    SYNC_CONFIG_STORAGE_KEYS.forEach((key) => {
      if (Object.hasOwn(result, key)) {
        localStorage.setItem(key, String(result[key]))
      }
    })
  }
  await migrateSyncConfig()
  await migrateLocalSyncStateToExtensionStorage()
}

onMounted(async () => {
  try {
    await hydrateSyncConfig()

    if (!isWeb) {
      // 远端覆盖本地后，store 由 liveQuery 更新；这里只同步 Chrome 原生菜单。
      syncManager.setOnRemoteImported(async () => {
        await updateContextMenus()
      })
    }

    const isRecovered = await syncManager.init()
    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("beforeunload", removeListener)
    if (document.visibilityState === "visible") {
      startRemotePoll()
    }

    if (!isWeb) {
      // 初次渲染：store 由 liveQuery 订阅 IDB；这里只需要同步 Chrome 原生菜单。
      await updateContextMenus()
    }

    // 启动时主动跑一次前台同步流：上传脏数据 + 拉取远端更新（带冲突检测）。
    // Web 端启动时合并 3 秒内的重复检查，扩展端沿用普通轮询间隔。
    // 如果 isRecovered 说明刚从远端恢复，没必要再来一遍。
    if (!isRecovered) {
      handlePageVisible(isWeb ? 3000 : undefined)
    }
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  removeListener()
  syncManager.setOnRemoteImported(undefined)
})
</script>
