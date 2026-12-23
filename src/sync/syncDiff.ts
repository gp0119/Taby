import type { SyncData } from "@/type"

export const SYNC_DATA_TABLES = [
  "spaces",
  "collections",
  "labels",
  "cards",
  "favicons",
] as const

export type SyncDataTableName = (typeof SYNC_DATA_TABLES)[number]

// spaces / collections / cards 之间存在强外键引用校验：
// 并发按单表 PATCH 时若只写其中一张表，可能与另一台设备交错产生悬空引用导致云端不可读。
// 因此三张核心结构表作为原子组一起上传，labels 和 favicons 仍可独立按变更上传。
const RELATIONAL_CORE_TABLES: readonly SyncDataTableName[] = [
  "spaces",
  "collections",
  "cards",
]

// 对比当前同步数据与本地 Base 快照，返回需要上传的表。
// 用于 Gist 按表增量 PATCH，未变更的独立表（尤其是大体积 favicons）不重复上传。
export function getChangedSyncTables(
  current: SyncData,
  base: SyncData | null,
): Partial<SyncData> {
  if (!base) return current
  const diff: Partial<SyncData> = {}
  let coreChanged = false
  for (const table of SYNC_DATA_TABLES) {
    if (JSON.stringify(current[table]) !== JSON.stringify(base[table])) {
      if (RELATIONAL_CORE_TABLES.includes(table)) {
        coreChanged = true
      } else {
        ;(diff as Record<SyncDataTableName, SyncData[SyncDataTableName]>)[
          table
        ] = current[table]
      }
    }
  }
  if (coreChanged) {
    for (const table of RELATIONAL_CORE_TABLES) {
      ;(diff as Record<SyncDataTableName, SyncData[SyncDataTableName]>)[table] =
        current[table]
    }
  }
  return diff
}

export class SyncPartialPatchDivergedError extends Error {
  constructor() {
    super(
      "Partial PATCH response diverged from expected local state due to concurrent remote edits.",
    )
    this.name = "SyncPartialPatchDivergedError"
  }
}

// 局部 PATCH 后校验响应中的未上传表是否与本地预期一致：
// 若任一未上传表与本地不同，说明在 GET 与 PATCH 之间有其他设备并发修改了其它表。
export function hasPartialPatchDivergence(
  uploadedTables: Partial<SyncData>,
  remoteData: SyncData,
  expectedFullData: SyncData,
): boolean {
  for (const table of SYNC_DATA_TABLES) {
    if (uploadedTables[table] !== undefined) continue
    if (
      JSON.stringify(remoteData[table]) !==
      JSON.stringify(expectedFullData[table])
    ) {
      return true
    }
  }
  return false
}
