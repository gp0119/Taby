import {
  SYNC_LAST_ETAG,
  SYNC_LAST_REMOTE_CHECK_TIME,
  SYNC_LAST_REMOTE_UPDATED_AT,
} from "@/utils/constants.ts"
import { SYNC_CONFIG_STORAGE_KEYS } from "@/sync/syncConfig.ts"
import {
  hasExtensionLocalStorage,
  hasExtensionSyncStorage,
  hasLocalStorage,
} from "@/utils/platform.ts"

const SYNC_STATE_PREFIXES = [
  SYNC_LAST_REMOTE_CHECK_TIME,
  SYNC_LAST_ETAG,
  SYNC_LAST_REMOTE_UPDATED_AT,
] as const

const isSyncStateKey = (key: string) =>
  SYNC_STATE_PREFIXES.some(
    (prefix) => key === prefix || key.startsWith(`${prefix}:`),
  )

export async function getSyncStateItem(key: string): Promise<string> {
  if (hasExtensionLocalStorage()) {
    const result = await chrome.storage.local.get(key)
    const value = result[key]
    if (typeof value === "string") return value
    if (hasLocalStorage()) {
      const legacy = localStorage.getItem(key)
      if (legacy) {
        await chrome.storage.local.set({ [key]: legacy })
        return legacy
      }
    }
    return ""
  }
  if (!hasLocalStorage()) return ""
  return localStorage.getItem(key) || ""
}

export async function setSyncStateItem(
  key: string,
  value: string,
): Promise<void> {
  if (hasLocalStorage()) {
    localStorage.setItem(key, value)
  }
  if (hasExtensionLocalStorage()) {
    await chrome.storage.local.set({ [key]: value })
  }
}

export async function removeSyncStateItems(keys: string[]): Promise<void> {
  if (!keys.length) return
  if (hasLocalStorage()) {
    keys.forEach((key) => localStorage.removeItem(key))
  }
  if (hasExtensionLocalStorage()) {
    await chrome.storage.local.remove(keys)
  }
}

// 启动时一次性把旧版本仅存于 localStorage 的同步状态与配置镜像到 chrome.storage.local，
// 供 MV3 Service Worker 在没有 localStorage 的环境下读取和更新。
export async function migrateLocalSyncStateToExtensionStorage(): Promise<void> {
  if (!hasExtensionLocalStorage() || !hasLocalStorage()) return

  const localStateKeys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && isSyncStateKey(key)) {
      localStateKeys.push(key)
    }
  }

  const keysToCheck = [
    ...new Set([...localStateKeys, ...SYNC_CONFIG_STORAGE_KEYS]),
  ]
  if (!keysToCheck.length) return

  const existing = await chrome.storage.local.get(keysToCheck)
  const updates: Record<string, string> = {}

  for (const key of localStateKeys) {
    if (typeof existing[key] === "string") continue
    const value = localStorage.getItem(key)
    if (value !== null) {
      updates[key] = value
    }
  }

  for (const key of SYNC_CONFIG_STORAGE_KEYS) {
    const value = localStorage.getItem(key)
    if (value !== null && existing[key] !== value) {
      updates[key] = value
    }
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates)
  }
}

// 统一读取同步配置，兼容 SPA / Web（localStorage）与 Service Worker（chrome.storage.local / sync）。
export async function readSyncConfigStorage(): Promise<
  Pick<Storage, "getItem">
> {
  if (hasLocalStorage()) {
    return localStorage
  }

  const map: Record<string, string> = {}
  const keys = [...SYNC_CONFIG_STORAGE_KEYS]
  if (hasExtensionSyncStorage()) {
    const synced = await chrome.storage.sync.get(keys)
    keys.forEach((key) => {
      if (Object.hasOwn(synced, key) && synced[key] !== undefined) {
        map[key] = String(synced[key])
      }
    })
  }
  if (hasExtensionLocalStorage()) {
    const local = await chrome.storage.local.get(keys)
    keys.forEach((key) => {
      if (Object.hasOwn(local, key) && local[key] !== undefined) {
        map[key] = String(local[key])
      }
    })
  }
  return {
    getItem: (key: string) => (Object.hasOwn(map, key) ? map[key] : null),
  }
}
