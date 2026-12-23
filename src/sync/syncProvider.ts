import { createGistManager } from "@/sync/gistManager.ts"
import { createWebdavManager } from "@/sync/webdavManager.ts"
import { SyncData } from "@/type.ts"
import { getWebdavConfig, hasWebdavConfig } from "@/sync/webdavConfig.ts"
import {
  getBackupProviderTypes,
  getGistCapability,
  getGistConfig,
  getGistConfigValues,
  getLegacySyncConfigMigration,
  getSyncProviderType,
  LEGACY_SYNC_STATE_KEYS,
} from "@/sync/syncConfig.ts"
import type { GistConfig, SyncProviderType } from "@/sync/syncConfig.ts"
import {
  hasExtensionLocalStorage,
  hasExtensionSyncStorage,
  hasLocalStorage,
} from "@/utils/platform"
import {
  readSyncConfigStorage,
  setSyncStateItem,
} from "@/sync/syncStateStorage.ts"
import {
  SYNC_WEBDAV_PASSWORD,
  SYNC_WEBDAV_USERNAME,
} from "@/utils/constants.ts"

export type { SyncProviderType } from "@/sync/syncConfig.ts"

export interface RemoteMeta {
  notModified: boolean
  updatedAt?: string
  etag?: string
  data?: SyncData
}

export interface UploadDataOptions {
  expectedFullData?: SyncData
}

export interface SyncRemoteProvider {
  getTargetKey(): string
  uploadData(
    data: Partial<SyncData>,
    options?: UploadDataOptions,
  ): Promise<string>
  fetchRemoteMeta(options?: { forceRead?: boolean }): Promise<RemoteMeta>
  clearSyncedRemoteState(): Promise<void>
  getLastRemoteUpdatedAt(): Promise<string>
  getLastEtag(): Promise<string>
  commitSyncedRemoteState(updatedAt?: string, etag?: string): Promise<void>
}

export interface SyncTarget {
  type: SyncProviderType
  provider: SyncRemoteProvider
  canUpload: boolean
  canDownload: boolean
  targetChanged?: boolean
}

export interface SyncTargets {
  primary: SyncTarget
  backups: SyncTarget[]
}

export const persistSyncValues = async (values: Record<string, string>) => {
  if (hasLocalStorage()) {
    Object.entries(values).forEach(([key, value]) => {
      localStorage.setItem(key, value)
    })
  }
  if (hasExtensionLocalStorage()) {
    await chrome.storage.local.set(values)
  }
  if (hasExtensionSyncStorage()) {
    await chrome.storage.sync.set(values)
  }
}

export const persistCreatedGist = async (
  config: GistConfig,
  gistId: string,
) => {
  await persistSyncValues(getGistConfigValues({ ...config, gistId }))
}

export const getSyncTarget = (
  type: SyncProviderType,
  storage: Pick<Storage, "getItem"> = localStorage,
): SyncTarget => {
  if (type === "webdav") {
    const config = getWebdavConfig(storage)
    const hasConfig = hasWebdavConfig(config)
    return {
      type,
      provider: createWebdavManager(config, {
        username: storage.getItem(SYNC_WEBDAV_USERNAME) || "",
        password: storage.getItem(SYNC_WEBDAV_PASSWORD) || "",
      }),
      canUpload: hasConfig,
      canDownload: hasConfig,
    }
  }

  const config = getGistConfig(type, storage)
  return {
    type,
    provider: createGistManager(config, (gistId) =>
      persistCreatedGist(config, gistId),
    ),
    ...getGistCapability(config),
  }
}

export const getSyncTargets = (
  storage: Pick<Storage, "getItem"> = localStorage,
): SyncTargets => ({
  primary: getSyncTarget(getSyncProviderType(storage), storage),
  backups: getBackupProviderTypes(storage).map((type) =>
    getSyncTarget(type, storage),
  ),
})

export const getSyncTargetsAsync = async (): Promise<SyncTargets> => {
  const storage = await readSyncConfigStorage()
  return getSyncTargets(storage)
}

export const hasSyncConfig = (mode: "upload" | "download") => {
  const type = getSyncProviderType()
  if (type === "webdav") return hasWebdavConfig()
  const { canUpload, canDownload } = getGistCapability(getGistConfig(type))
  return mode === "upload" ? canUpload : canDownload
}

export const migrateSyncConfig = async () => {
  const values = getLegacySyncConfigMigration(localStorage)
  if (!Object.keys(values).length) return

  for (const [key, value] of Object.entries(values)) {
    if (LEGACY_SYNC_STATE_KEYS.some((stateKey) => key.startsWith(stateKey))) {
      await setSyncStateItem(key, value)
    } else {
      localStorage.setItem(key, value)
    }
  }
  // 状态已按 provider 重新落库，旧的无后缀键不再有人读取
  LEGACY_SYNC_STATE_KEYS.forEach((key) => localStorage.removeItem(key))
  const configValues = Object.fromEntries(
    Object.entries(values).filter(
      ([key]) =>
        !LEGACY_SYNC_STATE_KEYS.some((stateKey) => key.startsWith(stateKey)),
    ),
  )
  if (hasExtensionLocalStorage() && Object.keys(configValues).length) {
    await chrome.storage.local.set(configValues)
  }
  if (hasExtensionSyncStorage() && Object.keys(configValues).length) {
    await chrome.storage.sync.set(configValues)
  }
}
