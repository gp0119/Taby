import Dexie, { type EntityTable } from "dexie"
import type { SyncData } from "@/type.ts"
import { validateSyncData } from "./validateSyncData.ts"

export interface SyncBaseVersion {
  updatedAt?: string
  etag?: string
}

interface SyncBaseSnapshotRecord {
  key: string
  updatedAt: number
  remoteUpdatedAt?: string
  remoteEtag?: string
  data: SyncData
}

// 独立的元数据库，用于保存最近一次同步一致时的 Base 快照（三方合并基准）。
// 不修改主库 TabyDatabase 的 schema 版本，避免升级不可回滚风险。
class SyncMetaDatabase extends Dexie {
  snapshots!: EntityTable<SyncBaseSnapshotRecord, "key">

  constructor() {
    super("TabySyncMeta")
    this.version(1).stores({
      snapshots: "key",
    })
  }
}

let metaDb: SyncMetaDatabase | null = null

function getMetaDb(): SyncMetaDatabase {
  if (!metaDb) {
    metaDb = new SyncMetaDatabase()
  }
  return metaDb
}

function normalizeWeakEtag(etag: string | undefined): string {
  return (etag ?? "").trim().replace(/^W\//, "")
}

export function isSyncBaseVersionMatch(
  stored: SyncBaseVersion | undefined,
  expected: SyncBaseVersion | undefined,
): boolean {
  const expectedEtag = normalizeWeakEtag(expected?.etag)
  const expectedUpdatedAt = expected?.updatedAt?.trim() || ""
  // 缺少可信的远端基线版本时，拒绝复用历史 Base，防止切回旧目标或状态缺失时误判删除
  if (!expectedEtag && !expectedUpdatedAt) return false

  const storedEtag = normalizeWeakEtag(stored?.etag)
  const storedUpdatedAt = stored?.updatedAt?.trim() || ""
  if (!storedEtag && !storedUpdatedAt) return false

  if (expectedEtag && storedEtag) {
    if (storedEtag !== expectedEtag) return false
  }
  if (expectedUpdatedAt && storedUpdatedAt) {
    if (storedUpdatedAt !== expectedUpdatedAt) return false
  }
  if (expectedEtag && !storedEtag && !expectedUpdatedAt) return false
  if (expectedUpdatedAt && !storedUpdatedAt && !expectedEtag) return false
  return true
}

export async function getSyncBaseSnapshot(
  targetKey: string,
  expectedVersion?: SyncBaseVersion,
): Promise<SyncData | null> {
  if (!targetKey) return null
  try {
    const record = await getMetaDb().snapshots.get(targetKey)
    if (!record?.data) return null
    if (
      !isSyncBaseVersionMatch(
        { updatedAt: record.remoteUpdatedAt, etag: record.remoteEtag },
        expectedVersion,
      )
    ) {
      return null
    }
    validateSyncData(record.data)
    return record.data
  } catch (err) {
    console.warn("Failed to read sync base snapshot:", err)
    return null
  }
}

export async function saveSyncBaseSnapshot(
  targetKey: string,
  data: SyncData,
  remoteVersion?: SyncBaseVersion,
): Promise<boolean> {
  if (!targetKey) return false
  try {
    await getMetaDb().snapshots.put({
      key: targetKey,
      updatedAt: Date.now(),
      ...(remoteVersion?.updatedAt
        ? { remoteUpdatedAt: remoteVersion.updatedAt }
        : {}),
      ...(remoteVersion?.etag ? { remoteEtag: remoteVersion.etag } : {}),
      data,
    })
    return true
  } catch (err) {
    console.warn(
      "Failed to save sync base snapshot; invalidating stale snapshot:",
      err,
    )
    await clearSyncBaseSnapshot(targetKey)
    return false
  }
}

export async function clearSyncBaseSnapshot(targetKey: string): Promise<void> {
  if (!targetKey) return
  try {
    await getMetaDb().snapshots.delete(targetKey)
  } catch (err) {
    console.warn("Failed to clear sync base snapshot:", err)
  }
}
