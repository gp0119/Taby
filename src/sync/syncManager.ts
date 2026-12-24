import { db } from "@/db/database.ts"
import dataManager from "@/db/index.ts"
import { SyncData } from "@/type.ts"
import { debounce, DebouncedFunc } from "lodash-es"
import {
  DEFAULT_SYNC_INTERVAL_MINUTES,
  SYNC_LAST_REMOTE_CHECK_TIME,
} from "@/utils/constants.ts"
import {
  getDirtyToken as getDirtyTokenAsync,
  markDirtyAsync,
  clearDirtyIfUnchanged as clearDirtyIfUnchangedAsync,
  onDirtyChanged,
  DirtyToken,
} from "@/sync/dirtyStorage.ts"
import { resetMainScrollPosition } from "@/utils/scrollPositionStorage"
import {
  getSyncTargetsAsync,
  RemoteMeta,
  SyncTarget,
  SyncTargets,
} from "@/sync/syncProvider.ts"
import type {
  SyncProviderType,
  SyncRemoteProvider,
} from "@/sync/syncProvider.ts"
import { getSyncStateItem, setSyncStateItem } from "@/sync/syncStateStorage.ts"
import {
  getSyncBaseSnapshot,
  saveSyncBaseSnapshot,
} from "@/sync/syncBaseStorage.ts"
import {
  mergeSyncData,
  MergeResult,
  shouldAllowAutoMerge,
} from "@/sync/mergeSyncData.ts"
import { isSyncDataCorruptionError } from "@/sync/validateSyncData.ts"
import {
  getChangedSyncTables,
  SyncPartialPatchDivergedError,
} from "@/sync/syncDiff.ts"

const UPLOAD_LOCK_NAME = "taby-sync-upload"
const REMOTE_CHECK_INTERVAL_MS = 1000 * 60 * 2 // 2 minutes

async function getSyncedVersion(provider: SyncRemoteProvider) {
  const [updatedAt, etag] = await Promise.all([
    provider.getLastRemoteUpdatedAt(),
    provider.getLastEtag(),
  ])
  return { updatedAt, etag }
}

async function getGistChanges(provider: SyncRemoteProvider, data: SyncData) {
  const base = await getSyncBaseSnapshot(
    provider.getTargetKey(),
    await getSyncedVersion(provider),
  )
  return getChangedSyncTables(data, base)
}

async function saveUploadedSnapshot(
  provider: SyncRemoteProvider,
  data: SyncData,
) {
  await saveSyncBaseSnapshot(
    provider.getTargetKey(),
    data,
    await getSyncedVersion(provider),
  )
}

interface UploadOptions {
  silent?: boolean
  allowOverwriteCorruptedRemote?: boolean
}

interface DownloadOptions {
  allowEmpty?: boolean
  targets?: SyncTargets
  onlyIfChanged?: boolean
}

export type ConflictResolution = "merge" | "local" | "remote" | "cancel"

export interface ConflictInfo {
  localDirtyAt: number | null
  remoteUpdatedAt: string
  localData: SyncData
  remoteData: SyncData
  mergePreview: MergeResult
}

export type ConflictHandler = (
  info: ConflictInfo,
) => Promise<ConflictResolution>

export type AutoMergedHandler = (result: MergeResult) => void

export type BackupSyncResult =
  | { type: SyncProviderType; success: true; targetId: string }
  | { type: SyncProviderType; success: false; error: unknown }

export interface SyncOperationResult {
  primaryTargetId?: string
  backups: BackupSyncResult[]
}

export class SyncConflictCancelledError extends Error {
  constructor() {
    super("Upload cancelled by user due to remote conflict.")
    this.name = "SyncConflictCancelledError"
  }
}

export class SyncConflictResolvedRemoteError extends Error {
  constructor(public readonly result: SyncOperationResult) {
    super("Upload skipped: user chose to use remote data on conflict.")
    this.name = "SyncConflictResolvedRemoteError"
  }
}

class SyncManager {
  private static instance: SyncManager
  SYNC_INTERVAL = 1000 * 60 * DEFAULT_SYNC_INTERVAL_MINUTES
  uploadDebounce: DebouncedFunc<() => Promise<SyncOperationResult | undefined>>
  private initPromise: Promise<boolean> | null = null
  private autoUploadTimer: ReturnType<typeof setTimeout> | null = null

  // dirty token 内存缓存（持久化在 chrome.storage.local，由 SW/SPA 共享）。
  // 启动时通过 hydrateDirty() 同步，运行中通过 onDirtyChanged 监听跨 context 变更。
  private _dirtyToken: DirtyToken | null = null

  // 冲突处理钩子，由 UI 层注入（弹窗让用户选择 merge / local / remote / cancel）。
  // 没有注入时取消上传，避免后台静默覆盖远端。
  private conflictHandler?: ConflictHandler

  setConflictHandler(handler: ConflictHandler | undefined) {
    this.conflictHandler = handler
  }

  // 无字段冲突时自动完成三方合并后的通知钩子（供 UI 层弹轻提示）
  private onAutoMerged?: AutoMergedHandler

  setOnAutoMerged(cb: AutoMergedHandler | undefined) {
    this.onAutoMerged = cb
  }

  // 远端数据被覆盖到本地后调用（例如冲突时用户选了 remote、或 autoDownload 触发后），
  // 由 UI 层注入用于刷新 store / 上下文菜单等。
  private onRemoteImported?: () => void | Promise<void>

  setOnRemoteImported(cb: (() => void | Promise<void>) | undefined) {
    this.onRemoteImported = cb
  }

  // 自动同步检测到云端数据损坏时触发（引导用户到设置页手动上传覆盖修复）
  private onRemoteCorrupted?: (error: unknown) => void

  setOnRemoteCorrupted(cb: ((error: unknown) => void) | undefined) {
    this.onRemoteCorrupted = cb
  }

  isDirty(): boolean {
    return this._dirtyToken !== null
  }

  // 给 UI 用的 dirty 时间戳（最近一次修改的近似时间），未 dirty 时返回 null
  getDirtyTimestamp(): number | null {
    return this._dirtyToken
  }

  // 标记本地有未上传的修改（异步落盘到 chrome.storage.local）
  async markDirty(): Promise<DirtyToken> {
    const next = await markDirtyAsync()
    this._dirtyToken = await getDirtyTokenAsync()
    return next
  }

  // 包装 uploadImmediate：把已知的"用户取消 / 选择 remote"等期望异常吞掉，
  // 仅记录真正的错误，避免 unhandled rejection 噪声。供 debounce / setTimeout 等无 try/catch 的调用处使用。
  private safeUpload = async (
    force: boolean = false,
    targets?: SyncTargets,
    options: UploadOptions = {},
  ): Promise<SyncOperationResult | undefined> => {
    try {
      return await this.uploadImmediate(force, targets, options)
    } catch (err) {
      if (
        err instanceof SyncConflictCancelledError ||
        err instanceof SyncConflictResolvedRemoteError
      ) {
        console.log("[sync] upload skipped:", err.message)
        return undefined
      }
      console.error("[sync] upload failed:", err)
      return undefined
    }
  }

  constructor() {
    this.uploadDebounce = debounce(
      () => this.safeUpload(),
      this.SYNC_INTERVAL,
      {
        leading: false,
        trailing: true,
        // 用户连续操作时不会无限延迟上传：最多 30 分钟必然触发一次。
        // 同时保证 maxWait ≥ wait（lodash 限制）。
        maxWait: Math.max(this.SYNC_INTERVAL, 30 * 60 * 1000),
      },
    )

    // 仅在页面上下文（SPA / Web）绑定 dataManager 修改回调与跨上下文 dirty 监听；
    // MV3 Service Worker 由 contextMenu.ts + backgroundSync.ts（chrome.alarms）接管。
    if (typeof window !== "undefined") {
      // 设置数据修改回调
      dataManager.setOnModify(() => this.triggerUpload())

      // 监听 dirty 在其它 context（例如 SW 后台脚本）中的变化，
      // 收到变化后更新内存缓存并按需触发延迟上传。
      onDirtyChanged((newToken) => {
        this._dirtyToken = newToken
        if (newToken !== null) {
          if (this.autoUploadTimer) {
            clearTimeout(this.autoUploadTimer)
            this.autoUploadTimer = null
          }
          this.uploadDebounce()
        }
      })
    }

    // 不在模块加载时提前初始化：由入口在完成同步配置水合与迁移后显式调用 init()。
  }

  public static getInstance(): SyncManager {
    if (!SyncManager.instance) {
      SyncManager.instance = new SyncManager()
    }
    return SyncManager.instance
  }

  // 异步初始化：先同步 dirty 状态，再检查完整性，最后决定是否创建默认数据
  private async initialize(): Promise<boolean> {
    await this.hydrateDirty()
    const isRecovered = await this.checkDataIntegrity()
    if (!isRecovered) {
      await this.initializeDefaultData()
      this.scheduleDirtyUpload()
    }
    return isRecovered
  }

  private async hydrateDirty() {
    try {
      this._dirtyToken = await getDirtyTokenAsync()
    } catch (err) {
      console.warn("hydrateDirty failed:", err)
      this._dirtyToken = null
    }
  }

  // 显式触发一次初始化（幂等，应在同步配置水合完成后调用）
  init(): Promise<boolean> {
    if (!this.initPromise) {
      this.initPromise = this.initialize()
    }
    return this.initPromise
  }

  // 等待初始化完成（供外部调用）
  async waitForInit(): Promise<boolean> {
    return await this.init()
  }

  private async createDefaultSpace() {
    await db.spaces.add({
      title: "My Collections",
      order: 1000,
      createdAt: Date.now(),
      icon: "StorefrontOutline",
    })
  }

  private async initializeDefaultData() {
    const spaceCount = await db.spaces.count()
    if (spaceCount > 0) return
    await this.createDefaultSpace()
    // 默认空间不触发修改通知；保留其它页面可能刚写入的 dirty 标记。
  }

  async checkDataIntegrity(): Promise<boolean> {
    try {
      const spaceCount = await db.spaces.count()
      // 仅当本地"真的空"且没有任何待上传修改时，才尝试从远端恢复
      if (spaceCount === 0 && !this.isDirty()) {
        if ((await getSyncTargetsAsync()).primary.canDownload) {
          console.warn("检测到本地数据为空，尝试从远程恢复...")
          try {
            await this.triggerDownload()
            return true
          } catch (err) {
            console.warn("远程恢复失败，回退到默认初始化:", err)
          }
        }
      }
    } catch (error) {
      console.error("数据完整性检查失败:", error)
    }
    return false
  }

  setInterval(value: number) {
    const nextInterval = value * 60 * 1000
    if (nextInterval !== this.SYNC_INTERVAL) {
      this.SYNC_INTERVAL = nextInterval
      this.uploadDebounce.cancel()
      this.uploadDebounce = debounce(
        () => this.safeUpload(),
        this.SYNC_INTERVAL,
        {
          leading: false,
          trailing: true,
          maxWait: Math.max(this.SYNC_INTERVAL, 30 * 60 * 1000),
        },
      )
    }
    if (this.initPromise) {
      void this.initPromise.then(() => this.scheduleDirtyUpload())
    }
  }

  private scheduleDirtyUpload() {
    if (this.autoUploadTimer) {
      clearTimeout(this.autoUploadTimer)
      this.autoUploadTimer = null
    }
    const dirtyToken = this._dirtyToken
    if (dirtyToken === null) return

    const elapsed = Date.now() - dirtyToken
    if (elapsed >= this.SYNC_INTERVAL) {
      void this.safeUpload()
      return
    }

    this.autoUploadTimer = setTimeout(
      () => this.safeUpload(),
      this.SYNC_INTERVAL - elapsed,
    )
  }

  private uploadBackups = async (
    data: SyncData,
    backups: SyncTarget[],
  ): Promise<BackupSyncResult[]> => {
    const settled = await Promise.allSettled(
      backups.map(async (target) => {
        if (!target.canUpload) {
          throw new Error(`${target.type} backup is not configured.`)
        }
        const { provider } = target
        if (target.type === "webdav") return provider.uploadData(data)

        const changes =
          target.canDownload && !target.targetChanged
            ? await getGistChanges(provider, data)
            : data
        let targetId: string
        try {
          targetId = await provider.uploadData(changes, {
            expectedFullData: data,
          })
        } catch (err) {
          if (!(err instanceof SyncPartialPatchDivergedError)) throw err
          // 备份单向跟随主服务。未上传的表与预期不符时，用完整快照修复一次。
          targetId = await provider.uploadData(data)
        }
        if (Object.keys(changes).length) {
          await saveUploadedSnapshot(provider, data)
        }
        return targetId
      }),
    )
    return settled.map((result, index) => {
      const type = backups[index].type
      if (result.status === "fulfilled") {
        return { type, success: true, targetId: result.value }
      }
      console.warn(`[sync] ${type} backup failed:`, result.reason)
      return { type, success: false, error: result.reason }
    })
  }

  // 手动上传允许没有待上传标记，仍然执行冲突检测。其他窗口持锁时跳过。
  uploadImmediate = async (
    force: boolean = false,
    targets?: SyncTargets,
    options: UploadOptions = {},
  ): Promise<SyncOperationResult | undefined> => {
    const resolvedTargets = targets ?? (await getSyncTargetsAsync())
    const runUpload = () => this.uploadLocked(force, resolvedTargets, options)

    if (typeof navigator !== "undefined" && navigator.locks) {
      return await navigator.locks.request(
        UPLOAD_LOCK_NAME,
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock) return undefined // 另一个 Tab 正在上传
          return await runUpload()
        },
      )
    }
    return await runUpload()
  }

  // 调用方已持有同步锁。轮询结果仅供本次上传的首次尝试使用。
  private async uploadLocked(
    force: boolean,
    resolvedTargets: SyncTargets,
    options: UploadOptions,
    polledMeta?: RemoteMeta,
  ) {
    const runUploadAttempt = async (
      allowRetryOnPartialDivergence: boolean,
    ): Promise<SyncOperationResult | undefined> => {
      if (!resolvedTargets.primary.canUpload) return

      const dirtyToken = await getDirtyTokenAsync()
      if (!force && dirtyToken === null) return

      // 冲突检测：仅当已经有可下载的远端目标时检查（首次创建 Gist 不需要）
      let conflictDecision: "no-conflict" | ConflictResolution = "no-conflict"
      if (resolvedTargets.primary.canDownload) {
        try {
          conflictDecision = await this.detectAndResolveConflict(
            resolvedTargets.primary.provider,
            !!resolvedTargets.primary.targetChanged,
            !!options.silent,
            allowRetryOnPartialDivergence ? polledMeta : undefined,
          )
        } catch (err) {
          if (
            options.allowOverwriteCorruptedRemote &&
            isSyncDataCorruptionError(err)
          ) {
            console.warn(
              "[sync] Remote data appears corrupted during confirmed manual upload; overwriting remote with full local snapshot:",
              err,
            )
            conflictDecision = "local"
          } else {
            if (!force && isSyncDataCorruptionError(err)) {
              this.onRemoteCorrupted?.(err)
            }
            throw err
          }
        }
        if (conflictDecision === "remote") {
          const data = await dataManager.getUploadData()
          const backups = await this.uploadBackups(
            data,
            resolvedTargets.backups,
          )
          throw new SyncConflictResolvedRemoteError({ backups })
        }
        if (conflictDecision === "cancel") {
          throw new SyncConflictCancelledError()
        }
        // "local" / "merge" / "no-conflict" → 继续上传
      }

      const data = await dataManager.getUploadData()
      // Gist 支持按文件局部 PATCH：非强制全量且存在本地 Base 快照时，只上传有变更的表
      const canPatchDiff =
        !force &&
        resolvedTargets.primary.type !== "webdav" &&
        resolvedTargets.primary.canDownload &&
        !resolvedTargets.primary.targetChanged &&
        (conflictDecision === "no-conflict" || conflictDecision === "merge")

      let uploadPayload: Partial<SyncData> = data
      if (canPatchDiff) {
        const changedTables = await getGistChanges(
          resolvedTargets.primary.provider,
          data,
        )
        if (Object.keys(changedTables).length === 0) {
          const backups =
            dirtyToken !== null && resolvedTargets.backups.length > 0
              ? await this.uploadBackups(data, resolvedTargets.backups)
              : []
          if (dirtyToken !== null) {
            await clearDirtyIfUnchangedAsync(dirtyToken)
            this._dirtyToken = await getDirtyTokenAsync()
          }
          return {
            primaryTargetId: undefined,
            backups,
          }
        }
        uploadPayload = changedTables
      }

      let newTargetId: string
      try {
        newTargetId = await resolvedTargets.primary.provider.uploadData(
          uploadPayload,
          canPatchDiff ? { expectedFullData: data } : undefined,
        )
      } catch (err) {
        if (err instanceof SyncPartialPatchDivergedError) {
          if (allowRetryOnPartialDivergence) {
            console.warn(
              "[sync] Partial PATCH detected concurrent edits in omitted tables; reconciling with remote...",
            )
            return await runUploadAttempt(false)
          }
          console.warn(
            "[sync] Partial PATCH diverged again; preserving dirty state for next sync.",
          )
          return undefined
        }
        throw err
      }
      await saveUploadedSnapshot(resolvedTargets.primary.provider, data)
      await this.markRemoteChecked(resolvedTargets.primary.provider)
      if (dirtyToken !== null) {
        await clearDirtyIfUnchangedAsync(dirtyToken)
        this._dirtyToken = await getDirtyTokenAsync()
      }
      return {
        primaryTargetId: newTargetId,
        backups: await this.uploadBackups(data, resolvedTargets.backups),
      }
    }

    return runUploadAttempt(true)
  }

  // 无冲突或选择合并后，由调用方写回主服务。
  // - no-conflict / local：调用方继续 PATCH。
  // - remote：调用方应停止上传（已经把远端 import 进来）。
  // - cancel：调用方应停止上传，保留 dirty。
  private async detectAndResolveConflict(
    provider: SyncTarget["provider"],
    targetChanged = false,
    silent = false,
    polledMeta?: RemoteMeta,
  ): Promise<"no-conflict" | ConflictResolution> {
    // 切换同步目标时强制读取远端完整内容（同时覆盖 Gist 和 WebDAV），避免旧 ETag 跳过冲突确认
    const meta =
      polledMeta ??
      (await provider.fetchRemoteMeta({
        forceRead: targetChanged,
      }))
    if (!targetChanged && meta.notModified) return "no-conflict"

    const lastSeen = await provider.getLastRemoteUpdatedAt()
    const lastEtag = await provider.getLastEtag()
    const remoteUpdatedAt = meta.updatedAt ?? ""

    // lastSeen 缺失通常意味着首次上传 / 元数据被清。保守处理：当远端有数据时也按冲突走，
    // 避免“配了一个共用的 gistId 但本地从没拉过远端”的场景被覆盖。
    const hasTimestampConflict =
      !!lastSeen &&
      !!remoteUpdatedAt &&
      this.isTimestampNewer(remoteUpdatedAt, lastSeen)
    const hasEtagConflict =
      !!lastSeen &&
      !!lastEtag &&
      !!meta.etag &&
      meta.etag.trim().replace(/^W\//, "") !==
        lastEtag.trim().replace(/^W\//, "")
    const isConflict =
      targetChanged || !lastSeen
        ? !!meta.data?.spaces?.length
        : !!meta.data && (hasTimestampConflict || hasEtagConflict)

    if (!isConflict) return "no-conflict"

    const dirtyToken = await getDirtyTokenAsync()
    const expectedData = await dataManager.getUploadData()
    const targetKey = provider.getTargetKey()
    // 切换同步目标时禁止复用历史 Base，强制走并集预览并由用户确认，防止静默覆盖旧目标数据
    const baseData =
      !targetChanged && targetKey
        ? await getSyncBaseSnapshot(targetKey, {
            updatedAt: lastSeen || undefined,
            etag: lastEtag || undefined,
          })
        : null

    // GitHub POST/PATCH 后可能出现 ETag 强弱前缀变化或 updated_at +1s 漂移，但实际内容与已知 Base 完全一致：
    // 直接刷新远端版本基线并视作无冲突，避免误弹“已自动合并”和整库重写。
    if (
      !targetChanged &&
      baseData &&
      meta.data &&
      JSON.stringify(meta.data) === JSON.stringify(baseData)
    ) {
      await provider.commitSyncedRemoteState(meta.updatedAt, meta.etag)
      await saveSyncBaseSnapshot(targetKey, baseData, {
        updatedAt: meta.updatedAt,
        etag: meta.etag,
      })
      return "no-conflict"
    }

    const mergePreview = mergeSyncData({
      base: baseData,
      local: expectedData,
      remote: meta.data!,
    })

    // 三方合并且无任何同字段/删改冲突，同时未将非空数据合并为空时，直接静默自动合并
    if (shouldAllowAutoMerge(mergePreview, expectedData, meta.data!)) {
      await this.applyMergedData(
        mergePreview.merged,
        expectedData,
        provider,
        meta,
      )
      this.onAutoMerged?.(mergePreview)
      return "merge"
    }

    if (silent || !this.conflictHandler) {
      console.warn(
        silent
          ? "Sync conflict detected during silent upload; deferring until page is visible."
          : "Sync conflict detected but no conflict handler registered; cancelling upload.",
        "Remote updated_at:",
        remoteUpdatedAt,
        "lastSeen:",
        lastSeen,
      )
      return "cancel"
    }

    let decision: ConflictResolution
    try {
      decision = await this.conflictHandler({
        localDirtyAt: dirtyToken,
        remoteUpdatedAt,
        localData: expectedData,
        remoteData: meta.data!,
        mergePreview,
      })
    } catch (err) {
      console.warn("conflictHandler threw, treating as cancel:", err)
      return "cancel"
    }

    if (decision === "cancel") return decision

    // 弹窗可能停留很久。确认后重新读取，避免将旧选择应用到已变化的数据上。
    const latest = await provider.fetchRemoteMeta({ forceRead: true })
    if (!latest.data || (await getDirtyTokenAsync()) !== dirtyToken)
      return "cancel"
    if (JSON.stringify(latest.data) !== JSON.stringify(meta.data)) {
      return this.detectAndResolveConflict(
        provider,
        targetChanged,
        silent,
        latest,
      )
    }

    if (decision === "merge") {
      await this.applyMergedData(
        mergePreview.merged,
        expectedData,
        provider,
        latest,
      )
    } else if (decision === "remote") {
      await this.importRemoteData(latest.data, {
        allowEmpty: true,
        expectedData,
        dirtyToken,
      })
      await this.markRemoteChecked(provider)
      await provider.commitSyncedRemoteState(latest.updatedAt, latest.etag)
      await saveSyncBaseSnapshot(provider.getTargetKey(), latest.data, {
        updatedAt: latest.updatedAt,
        etag: latest.etag,
      })
    }
    // 选择本地版本时，调用方执行全量覆盖。
    return decision
  }

  private async applyMergedData(
    merged: SyncData,
    expectedData: SyncData,
    provider: SyncTarget["provider"],
    remoteMeta: RemoteMeta,
  ) {
    await dataManager.importData(merged, expectedData)
    resetMainScrollPosition()
    // 先把远端状态与 Base 提升到已吸收的远端版本：
    // 即使随后上传 merged 失败，下次重试时本地已是完整合并结果且不会重复触发旧冲突。
    await provider.commitSyncedRemoteState(
      remoteMeta.updatedAt,
      remoteMeta.etag,
    )
    if (remoteMeta.data) {
      await saveSyncBaseSnapshot(provider.getTargetKey(), remoteMeta.data, {
        updatedAt: remoteMeta.updatedAt,
        etag: remoteMeta.etag,
      })
    }
    try {
      await this.onRemoteImported?.()
    } catch (err) {
      console.warn("onRemoteImported callback failed:", err)
    }
  }

  private isTimestampNewer(remoteUpdatedAt: string, lastSeen: string): boolean {
    const remoteTime = Date.parse(remoteUpdatedAt)
    const lastSeenTime = Date.parse(lastSeen)
    if (!Number.isNaN(remoteTime) && !Number.isNaN(lastSeenTime)) {
      return remoteTime > lastSeenTime
    }
    return remoteUpdatedAt > lastSeen
  }

  // 供 dataManager 调用：标记 dirty 并触发延迟上传
  triggerUpload = () => {
    void this.markDirty().catch((err) => {
      console.error("markDirty failed:", err)
    })
    if (this.autoUploadTimer) {
      clearTimeout(this.autoUploadTimer)
      this.autoUploadTimer = null
    }
    this.uploadDebounce()
  }

  // 手动上传全部数据（设置页面"上传"按钮）。失败抛错，避免调用方把未执行当成成功。
  uploadAll = async (
    targets?: SyncTargets,
    options: { allowOverwriteCorruptedRemote?: boolean } = {},
  ): Promise<SyncOperationResult> => {
    const result = await this.uploadImmediate(true, targets, {
      allowOverwriteCorruptedRemote: !!options.allowOverwriteCorruptedRemote,
    })
    if (!result) {
      throw new Error(
        "Upload skipped: another upload is in progress or no access token configured.",
      )
    }
    return result
  }

  private importRemoteData = async (
    data: SyncData,
    options: {
      allowEmpty?: boolean
      expectedData: SyncData
      dirtyToken: DirtyToken | null
    },
  ): Promise<SyncData> => {
    const { allowEmpty = false } = options

    const isRemoteEmpty = !data?.spaces || data.spaces.length === 0
    if (isRemoteEmpty && !allowEmpty) {
      throw new Error(
        "Remote data is empty or invalid; aborting download to protect local data.",
      )
    }

    await dataManager.importData(data, options.expectedData)
    resetMainScrollPosition()
    await clearDirtyIfUnchangedAsync(options.dirtyToken)
    this._dirtyToken = await getDirtyTokenAsync()
    try {
      await this.onRemoteImported?.()
    } catch (err) {
      console.warn("onRemoteImported callback failed:", err)
    }
    return data
  }

  // allowEmpty: 用户在 UI 中显式确认覆盖时（同步对话框、版本回滚）才允许传 true。
  // 所有自动调用必须保持默认 false，避免远端损坏导致本地全清。
  triggerDownload = async (options: DownloadOptions = {}) => {
    const targets = options.targets ?? (await getSyncTargetsAsync())
    const runDownload = () => this.downloadLocked(targets, options)
    if (typeof navigator !== "undefined" && navigator.locks) {
      return navigator.locks.request(UPLOAD_LOCK_NAME, runDownload)
    }
    return runDownload()
  }

  private async downloadLocked(targets: SyncTargets, options: DownloadOptions) {
    if (!targets.primary.canDownload) {
      throw new Error("Primary sync is not configured for download.")
    }
    const expectedData = await dataManager.getUploadData()
    const dirtyToken = await getDirtyTokenAsync()
    if (!options.allowEmpty && dirtyToken !== null) {
      throw new Error(
        "Local data has pending changes; automatic download cancelled.",
      )
    }
    const provider = targets.primary.provider
    const meta = await provider.fetchRemoteMeta({
      forceRead: !options.onlyIfChanged,
    })
    if (options.onlyIfChanged && (meta.notModified || !meta.data)) {
      return { backups: [], downloaded: false }
    }
    if (!meta.data) throw new Error("Remote sync data is missing")
    if (
      options.onlyIfChanged &&
      JSON.stringify(meta.data) === JSON.stringify(expectedData)
    ) {
      await provider.commitSyncedRemoteState(meta.updatedAt, meta.etag)
      await saveSyncBaseSnapshot(provider.getTargetKey(), meta.data, {
        updatedAt: meta.updatedAt,
        etag: meta.etag,
      })
      return { backups: [], downloaded: false }
    }
    await this.importRemoteData(meta.data, {
      ...options,
      expectedData,
      dirtyToken,
    })
    await this.markRemoteChecked(provider)
    await provider.commitSyncedRemoteState(meta.updatedAt, meta.etag)
    await saveSyncBaseSnapshot(provider.getTargetKey(), meta.data, {
      updatedAt: meta.updatedAt,
      etag: meta.etag,
    })
    return {
      backups: await this.uploadBackups(meta.data, targets.backups),
      downloaded: true,
    }
  }

  private checkKey(provider: SyncTarget["provider"]) {
    return `${SYNC_LAST_REMOTE_CHECK_TIME}:${provider.getTargetKey()}`
  }

  private async markRemoteChecked(provider: SyncTarget["provider"]) {
    await setSyncStateItem(this.checkKey(provider), String(Date.now()))
  }

  // 在同一把锁内检查间隔、读取远端、下载或上传，避免多标签页重复请求。
  private async pollLocked(minInterval: number, resume: boolean) {
    const targets = await getSyncTargetsAsync()
    if (!targets.primary.canDownload) return false
    const { provider } = targets.primary
    const lastCheck = Number(await getSyncStateItem(this.checkKey(provider)))
    const elapsed = Date.now() - lastCheck
    const token = await getDirtyTokenAsync()
    const due = () => token !== null && Date.now() - token >= this.SYNC_INTERVAL
    // 刚到期时由先拿到锁的定时器完成上传，避免轮询占锁导致上传计时器跳过。
    const newlyDue = token !== null && lastCheck < token + this.SYNC_INTERVAL
    if (
      !((resume || newlyDue) && due()) &&
      lastCheck > 0 &&
      elapsed >= 0 &&
      elapsed < minInterval
    )
      return false

    await this.markRemoteChecked(provider)
    if (token === null) {
      return (await this.downloadLocked(targets, { onlyIfChanged: true }))
        .downloaded
    }

    const meta = await provider.fetchRemoteMeta({
      forceRead: !!targets.primary.targetChanged,
    })
    // 请求期间上传倒计时可能刚好到期。304 只表示远端未变，本地仍需按时上传。
    if ((meta.notModified || !meta.data) && !due()) return false
    if ((await getDirtyTokenAsync()) !== token) return false
    if (
      (await getSyncTargetsAsync()).primary.provider.getTargetKey() !==
      provider.getTargetKey()
    )
      return false
    await this.uploadLocked(false, targets, {}, meta)
    return false
  }

  autoDownload = async (
    options: {
      forceCheck?: boolean
      resume?: boolean
      minInterval?: number
    } = {},
  ): Promise<boolean> => {
    const run = () =>
      this.pollLocked(
        options.forceCheck
          ? 0
          : (options.minInterval ?? REMOTE_CHECK_INTERVAL_MS),
        !!options.resume,
      )
    try {
      if (typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request(
          UPLOAD_LOCK_NAME,
          { ifAvailable: true },
          (lock) => (lock ? run() : false),
        )
      }
      return await run()
    } catch (error) {
      if (
        error instanceof SyncConflictCancelledError ||
        error instanceof SyncConflictResolvedRemoteError
      )
        return false
      if (isSyncDataCorruptionError(error)) this.onRemoteCorrupted?.(error)
      console.error("Error during autoDownload check:", error)
      return false
    }
  }

  // 页面切到后台时静默尝试上传未保存修改：无冲突直接落云端，有冲突则保留 dirty 等回到前台处理。
  // respectInterval=true 时尊重用户设置的保存间隔（扩展端已有 SW alarm 兜底，避免每次切标签页都提前上传）。
  flushDirtySilently = async (options: { respectInterval?: boolean } = {}) => {
    const targets = await getSyncTargetsAsync()
    if (!targets.primary.canDownload) return
    const dirtyToken = this._dirtyToken
    if (dirtyToken === null) return
    if (
      options.respectInterval &&
      Date.now() - dirtyToken < this.SYNC_INTERVAL
    ) {
      return
    }
    await this.safeUpload(false, targets, { silent: true })
  }
}

export default SyncManager.getInstance()
