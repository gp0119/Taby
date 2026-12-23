import type {
  Collection,
  Favicon,
  Label,
  Space,
  SyncCard,
  SyncData,
} from "@/type"
import { validateSyncData } from "./validateSyncData.ts"

export interface MergeStats {
  addedSpaces: number
  updatedSpaces: number
  deletedSpaces: number
  addedCollections: number
  updatedCollections: number
  deletedCollections: number
  addedCards: number
  updatedCards: number
  deletedCards: number
  addedLabels: number
  updatedLabels: number
  deletedLabels: number
  fieldConflicts: number
}

export interface MergeResult {
  mode: "three-way" | "union"
  merged: SyncData
  stats: MergeStats
  hasFieldConflicts: boolean
}

export interface MergeSyncDataInput {
  base: SyncData | null
  local: SyncData
  remote: SyncData
  conflictPreference?: "local" | "remote"
}

interface CardDraft {
  id: number
  title: string
  url: string
  description: string
  collectionId: number
  order: number
  createdAt?: number
  faviconUrl?: string
}

function createEmptyStats(): MergeStats {
  return {
    addedSpaces: 0,
    updatedSpaces: 0,
    deletedSpaces: 0,
    addedCollections: 0,
    updatedCollections: 0,
    deletedCollections: 0,
    addedCards: 0,
    updatedCards: 0,
    deletedCards: 0,
    addedLabels: 0,
    updatedLabels: 0,
    deletedLabels: 0,
    fieldConflicts: 0,
  }
}

function maxIdOf(lists: Array<Array<{ id: number }>>): number {
  let max = 0
  for (const list of lists) {
    for (const item of list) {
      if (item.id > max) max = item.id
    }
  }
  return max
}

function normalizeOptionalString(value: string | undefined): string {
  return value ?? ""
}

function mergeScalar<T>(
  baseVal: T,
  localVal: T,
  remoteVal: T,
  preference: "local" | "remote",
  onConflict: () => void,
): { value: T; changed: boolean } {
  const localChanged = localVal !== baseVal
  const remoteChanged = remoteVal !== baseVal
  if (!localChanged && !remoteChanged) {
    return { value: baseVal, changed: false }
  }
  if (localChanged && !remoteChanged) {
    return { value: localVal, changed: true }
  }
  if (!localChanged && remoteChanged) {
    return { value: remoteVal, changed: true }
  }
  if (localVal === remoteVal) {
    return { value: localVal, changed: true }
  }
  onConflict()
  return {
    value: preference === "local" ? localVal : remoteVal,
    changed: true,
  }
}

function sameNumberSet(a: number[], b: number[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const item of setA) {
    if (!setB.has(item)) return false
  }
  return true
}

function buildFaviconUrlMap(data: SyncData): Map<number, string> {
  return new Map(data.favicons.map((icon) => [icon.id, icon.url]))
}

function rebuildFaviconsAndCards(
  drafts: CardDraft[],
  preferredSources: SyncData[],
): { cards: SyncCard[]; favicons: Favicon[] } {
  const preferredIdByUrl = new Map<string, number>()
  const usedFaviconIds = new Set<number>()
  let nextFaviconId =
    maxIdOf(preferredSources.map((source) => source.favicons)) + 1

  for (const source of preferredSources) {
    for (const icon of source.favicons) {
      if (!icon.url || preferredIdByUrl.has(icon.url)) continue
      if (!usedFaviconIds.has(icon.id)) {
        preferredIdByUrl.set(icon.url, icon.id)
      }
    }
  }

  const finalIdByUrl = new Map<string, number>()
  const favicons: Favicon[] = []

  const getOrCreateFaviconId = (url?: string): number | undefined => {
    const trimmed = url?.trim()
    if (!trimmed) return undefined
    const existing = finalIdByUrl.get(trimmed)
    if (existing !== undefined) return existing

    const preferred = preferredIdByUrl.get(trimmed)
    let id: number
    if (preferred !== undefined && !usedFaviconIds.has(preferred)) {
      id = preferred
    } else {
      id = nextFaviconId++
    }
    usedFaviconIds.add(id)
    finalIdByUrl.set(trimmed, id)
    favicons.push({ id, url: trimmed })
    return id
  }

  const cards: SyncCard[] = drafts
    .map((draft) => {
      const faviconId = getOrCreateFaviconId(draft.faviconUrl)
      return {
        id: draft.id,
        title: draft.title,
        url: draft.url,
        order: draft.order,
        ...(draft.description ? { description: draft.description } : {}),
        collectionId: draft.collectionId,
        ...(faviconId !== undefined && { faviconId }),
        ...(draft.createdAt !== undefined && { createdAt: draft.createdAt }),
      }
    })
    .sort(
      (a, b) =>
        a.collectionId - b.collectionId || a.order - b.order || a.id - b.id,
    )

  favicons.sort((a, b) => a.id - b.id)
  return { cards, favicons }
}

function mergeUnion(local: SyncData, remote: SyncData): MergeResult {
  const stats = createEmptyStats()
  const remoteFaviconUrls = buildFaviconUrlMap(remote)
  const localFaviconUrls = buildFaviconUrlMap(local)

  let nextSpaceId = maxIdOf([remote.spaces, local.spaces]) + 1
  let nextLabelId = maxIdOf([remote.labels, local.labels]) + 1
  let nextCollectionId = maxIdOf([remote.collections, local.collections]) + 1
  let nextCardId = maxIdOf([remote.cards, local.cards]) + 1

  // 1. Labels：按 title 去重合并
  const mergedLabels = new Map<number, Label>()
  const labelIdByTitle = new Map<string, number>()
  const localLabelIdMap = new Map<number, number>()

  for (const label of remote.labels) {
    mergedLabels.set(label.id, { ...label })
    if (!labelIdByTitle.has(label.title)) {
      labelIdByTitle.set(label.title, label.id)
    }
  }
  for (const label of local.labels) {
    const existingId = labelIdByTitle.get(label.title)
    if (existingId !== undefined) {
      localLabelIdMap.set(label.id, existingId)
    } else {
      const finalId = mergedLabels.has(label.id) ? nextLabelId++ : label.id
      mergedLabels.set(finalId, { ...label, id: finalId })
      labelIdByTitle.set(label.title, finalId)
      localLabelIdMap.set(label.id, finalId)
      stats.addedLabels++
    }
  }

  // 2. Spaces：按 title 合并同名空间，其余追加
  const mergedSpaces = new Map<number, Space>()
  const spaceIdByTitle = new Map<string, number>()
  const localSpaceIdMap = new Map<number, number>()
  let maxSpaceOrder = 0

  for (const space of remote.spaces) {
    mergedSpaces.set(space.id, { ...space })
    if (!spaceIdByTitle.has(space.title)) {
      spaceIdByTitle.set(space.title, space.id)
    }
    if (space.order > maxSpaceOrder) maxSpaceOrder = space.order
  }
  for (const space of local.spaces) {
    const existingId = spaceIdByTitle.get(space.title)
    if (existingId !== undefined) {
      localSpaceIdMap.set(space.id, existingId)
    } else {
      const finalId = mergedSpaces.has(space.id) ? nextSpaceId++ : space.id
      maxSpaceOrder += 1000
      mergedSpaces.set(finalId, {
        ...space,
        id: finalId,
        order: maxSpaceOrder,
      })
      spaceIdByTitle.set(space.title, finalId)
      localSpaceIdMap.set(space.id, finalId)
      stats.addedSpaces++
    }
  }

  // 3. Collections：同空间下按 title 合并，其余追加
  const mergedCollections = new Map<number, Collection>()
  const collectionKeyToId = new Map<string, number>()
  const localCollectionIdMap = new Map<number, number>()
  const maxColOrderBySpace = new Map<number, number>()

  for (const col of remote.collections) {
    mergedCollections.set(col.id, {
      ...col,
      labelIds: [...new Set(col.labelIds.filter((id) => mergedLabels.has(id)))],
    })
    const key = `${col.spaceId}::${col.title}`
    if (!collectionKeyToId.has(key)) {
      collectionKeyToId.set(key, col.id)
    }
    const prevMax = maxColOrderBySpace.get(col.spaceId) ?? 0
    if (col.order > prevMax) maxColOrderBySpace.set(col.spaceId, col.order)
  }

  for (const col of local.collections) {
    const targetSpaceId = localSpaceIdMap.get(col.spaceId)
    if (targetSpaceId === undefined) continue
    const mappedLabelIds = [
      ...new Set(
        col.labelIds
          .map((id) => localLabelIdMap.get(id))
          .filter(
            (id): id is number => id !== undefined && mergedLabels.has(id),
          ),
      ),
    ]
    const key = `${targetSpaceId}::${col.title}`
    const existingId = collectionKeyToId.get(key)
    if (existingId !== undefined) {
      localCollectionIdMap.set(col.id, existingId)
      const existing = mergedCollections.get(existingId)!
      existing.labelIds = [
        ...new Set([...existing.labelIds, ...mappedLabelIds]),
      ]
    } else {
      const finalId = mergedCollections.has(col.id)
        ? nextCollectionId++
        : col.id
      const nextOrder = (maxColOrderBySpace.get(targetSpaceId) ?? 0) + 1000
      maxColOrderBySpace.set(targetSpaceId, nextOrder)
      mergedCollections.set(finalId, {
        ...col,
        id: finalId,
        spaceId: targetSpaceId,
        order: nextOrder,
        labelIds: mappedLabelIds,
      })
      collectionKeyToId.set(key, finalId)
      localCollectionIdMap.set(col.id, finalId)
      stats.addedCollections++
    }
  }

  // 4. Cards：同分组下按 url 去重（并补全空缺的 description/favicon），其余追加
  const cardDrafts: CardDraft[] = []
  const usedCardIds = new Set<number>()
  const cardDraftByCollectionAndUrl = new Map<string, CardDraft>()
  const maxCardOrderByCol = new Map<number, number>()

  for (const card of remote.cards) {
    if (!mergedCollections.has(card.collectionId)) continue
    usedCardIds.add(card.id)
    const draft: CardDraft = {
      id: card.id,
      title: card.title,
      url: card.url,
      description: card.description ?? "",
      collectionId: card.collectionId,
      order: card.order,
      createdAt: card.createdAt,
      faviconUrl: card.faviconId
        ? remoteFaviconUrls.get(card.faviconId)
        : undefined,
    }
    cardDrafts.push(draft)
    const urlKey = JSON.stringify([card.collectionId, card.url])
    if (!cardDraftByCollectionAndUrl.has(urlKey)) {
      cardDraftByCollectionAndUrl.set(urlKey, draft)
    }
    const prevMax = maxCardOrderByCol.get(card.collectionId) ?? 0
    if (card.order > prevMax)
      maxCardOrderByCol.set(card.collectionId, card.order)
  }

  for (const card of local.cards) {
    const targetCollectionId = localCollectionIdMap.get(card.collectionId)
    if (targetCollectionId === undefined) continue
    const lDesc = card.description ?? ""
    const lFavUrl = card.faviconId
      ? localFaviconUrls.get(card.faviconId)
      : undefined
    const urlKey = JSON.stringify([targetCollectionId, card.url])
    const existing = cardDraftByCollectionAndUrl.get(urlKey)
    if (existing) {
      if (!existing.description && lDesc) {
        existing.description = lDesc
      }
      if (!existing.faviconUrl && lFavUrl) {
        existing.faviconUrl = lFavUrl
      }
      continue
    }

    const finalId = usedCardIds.has(card.id) ? nextCardId++ : card.id
    usedCardIds.add(finalId)
    const nextOrder = (maxCardOrderByCol.get(targetCollectionId) ?? 0) + 1000
    maxCardOrderByCol.set(targetCollectionId, nextOrder)
    const draft: CardDraft = {
      id: finalId,
      title: card.title,
      url: card.url,
      description: lDesc,
      collectionId: targetCollectionId,
      order: nextOrder,
      createdAt: card.createdAt,
      faviconUrl: lFavUrl,
    }
    cardDraftByCollectionAndUrl.set(urlKey, draft)
    cardDrafts.push(draft)
    stats.addedCards++
  }

  const { cards, favicons } = rebuildFaviconsAndCards(cardDrafts, [
    remote,
    local,
  ])
  const merged: SyncData = {
    spaces: [...mergedSpaces.values()].sort(
      (a, b) => a.order - b.order || a.id - b.id,
    ),
    collections: [...mergedCollections.values()].sort(
      (a, b) => a.spaceId - b.spaceId || a.order - b.order || a.id - b.id,
    ),
    labels: [...mergedLabels.values()].sort((a, b) => a.id - b.id),
    cards,
    favicons,
  }
  validateSyncData(merged)

  return {
    mode: "union",
    merged,
    stats,
    hasFieldConflicts: false,
  }
}

export function wouldMergeEmptyAllSpaces(
  mergePreview: MergeResult,
  localData: SyncData,
  remoteData: SyncData,
): boolean {
  const hasNonEmptySource =
    localData.spaces.length > 0 || remoteData.spaces.length > 0
  return hasNonEmptySource && mergePreview.merged.spaces.length === 0
}

export function shouldAllowAutoMerge(
  mergePreview: MergeResult,
  localData: SyncData,
  remoteData: SyncData,
): boolean {
  if (mergePreview.mode !== "three-way" || mergePreview.hasFieldConflicts) {
    return false
  }
  if (wouldMergeEmptyAllSpaces(mergePreview, localData, remoteData)) {
    return false
  }
  return true
}

export function mergeSyncData(input: MergeSyncDataInput): MergeResult {
  const { base, local, remote, conflictPreference = "local" } = input
  if (!base) {
    return mergeUnion(local, remote)
  }

  const stats = createEmptyStats()
  const onConflict = () => {
    stats.fieldConflicts++
  }

  // 两端新增的父级可能同 ID，先按各自的映射比较。只恢复最终选中的父级，
  // 避免另一端尚未移动的引用把已移空并删除的分组或空间复活。
  const mergeParentId = (
    baseId: number,
    localId: number,
    remoteId: number,
    localIds: Map<number, number>,
    remoteIds: Map<number, number>,
    onConflict: () => void,
    ensureParent: (id: number, source: "local" | "remote") => number,
  ) => {
    const mappedLocal = localIds.get(localId) ?? localId
    const mappedRemote = remoteIds.get(remoteId) ?? remoteId
    const selected = mergeScalar(
      baseId,
      mappedLocal,
      mappedRemote,
      conflictPreference,
      onConflict,
    )
    const value =
      selected.value === mappedLocal
        ? ensureParent(localId, "local")
        : ensureParent(remoteId, "remote")
    return { value, changed: value !== baseId }
  }

  const baseSpaces = new Map(base.spaces.map((s) => [s.id, s]))
  const localSpaces = new Map(local.spaces.map((s) => [s.id, s]))
  const remoteSpaces = new Map(remote.spaces.map((s) => [s.id, s]))

  const baseLabels = new Map(base.labels.map((l) => [l.id, l]))
  const localLabels = new Map(local.labels.map((l) => [l.id, l]))
  const remoteLabels = new Map(remote.labels.map((l) => [l.id, l]))

  const baseCollections = new Map(base.collections.map((c) => [c.id, c]))
  const localCollections = new Map(local.collections.map((c) => [c.id, c]))
  const remoteCollections = new Map(remote.collections.map((c) => [c.id, c]))

  const baseCards = new Map(base.cards.map((c) => [c.id, c]))
  const localCards = new Map(local.cards.map((c) => [c.id, c]))
  const remoteCards = new Map(remote.cards.map((c) => [c.id, c]))

  const baseFaviconUrls = buildFaviconUrlMap(base)
  const localFaviconUrls = buildFaviconUrlMap(local)
  const remoteFaviconUrls = buildFaviconUrlMap(remote)

  let nextSpaceId = maxIdOf([base.spaces, local.spaces, remote.spaces]) + 1
  let nextLabelId = maxIdOf([base.labels, local.labels, remote.labels]) + 1
  let nextCollectionId =
    maxIdOf([base.collections, local.collections, remote.collections]) + 1
  let nextCardId = maxIdOf([base.cards, local.cards, remote.cards]) + 1

  // ------------------------------------------------------------------
  // 1. Labels：三方合并 + 新增标签按 title 去重
  // ------------------------------------------------------------------
  const mergedLabels = new Map<number, Label>()
  const labelIdByTitle = new Map<string, number>()
  const localLabelIdMap = new Map<number, number>()
  const remoteLabelIdMap = new Map<number, number>()

  for (const baseLabel of base.labels) {
    const id = baseLabel.id
    const l = localLabels.get(id)
    const r = remoteLabels.get(id)
    if (!l && !r) {
      stats.deletedLabels++
      continue
    }
    if (!l && r) {
      const rChanged =
        r.title !== baseLabel.title || r.color !== baseLabel.color
      if (!rChanged) {
        stats.deletedLabels++
        continue
      }
      onConflict()
      stats.updatedLabels++
      mergedLabels.set(id, { ...r })
      remoteLabelIdMap.set(id, id)
      labelIdByTitle.set(r.title, id)
      continue
    }
    if (l && !r) {
      const lChanged =
        l.title !== baseLabel.title || l.color !== baseLabel.color
      if (!lChanged) {
        stats.deletedLabels++
        continue
      }
      onConflict()
      stats.updatedLabels++
      mergedLabels.set(id, { ...l })
      localLabelIdMap.set(id, id)
      labelIdByTitle.set(l.title, id)
      continue
    }

    const title = mergeScalar(
      baseLabel.title,
      l!.title,
      r!.title,
      conflictPreference,
      onConflict,
    )
    const color = mergeScalar(
      baseLabel.color,
      l!.color,
      r!.color,
      conflictPreference,
      onConflict,
    )
    if (title.changed || color.changed) stats.updatedLabels++
    const merged: Label = { id, title: title.value, color: color.value }
    mergedLabels.set(id, merged)
    localLabelIdMap.set(id, id)
    remoteLabelIdMap.set(id, id)
    labelIdByTitle.set(merged.title, id)
  }

  for (const r of remote.labels) {
    if (baseLabels.has(r.id)) continue
    const existingId = labelIdByTitle.get(r.title)
    if (existingId !== undefined) {
      remoteLabelIdMap.set(r.id, existingId)
    } else {
      const finalId = mergedLabels.has(r.id) ? nextLabelId++ : r.id
      mergedLabels.set(finalId, { ...r, id: finalId })
      remoteLabelIdMap.set(r.id, finalId)
      labelIdByTitle.set(r.title, finalId)
      stats.addedLabels++
    }
  }

  for (const l of local.labels) {
    if (baseLabels.has(l.id)) continue
    const existingId = labelIdByTitle.get(l.title)
    if (existingId !== undefined) {
      localLabelIdMap.set(l.id, existingId)
    } else {
      const finalId = mergedLabels.has(l.id) ? nextLabelId++ : l.id
      mergedLabels.set(finalId, { ...l, id: finalId })
      localLabelIdMap.set(l.id, finalId)
      labelIdByTitle.set(l.title, finalId)
      stats.addedLabels++
    }
  }

  // ------------------------------------------------------------------
  // 2. Spaces：三方合并 + 被删空间按需复活（若另一端往里加了分组）
  // ------------------------------------------------------------------
  const mergedSpaces = new Map<number, Space>()
  const deletedBaseSpaces = new Map<number, Space>()
  const localSpaceIdMap = new Map<number, number>()
  const remoteSpaceIdMap = new Map<number, number>()

  for (const baseSpace of base.spaces) {
    const id = baseSpace.id
    const l = localSpaces.get(id)
    const r = remoteSpaces.get(id)
    if (!l && !r) {
      stats.deletedSpaces++
      continue
    }
    if (!l && r) {
      const rChanged =
        r.title !== baseSpace.title ||
        normalizeOptionalString(r.icon) !==
          normalizeOptionalString(baseSpace.icon) ||
        r.order !== baseSpace.order
      if (!rChanged) {
        deletedBaseSpaces.set(id, { ...r })
        stats.deletedSpaces++
        continue
      }
      onConflict()
      stats.updatedSpaces++
      mergedSpaces.set(id, { ...r })
      remoteSpaceIdMap.set(id, id)
      continue
    }
    if (l && !r) {
      const lChanged =
        l.title !== baseSpace.title ||
        normalizeOptionalString(l.icon) !==
          normalizeOptionalString(baseSpace.icon) ||
        l.order !== baseSpace.order
      if (!lChanged) {
        deletedBaseSpaces.set(id, { ...l })
        stats.deletedSpaces++
        continue
      }
      onConflict()
      stats.updatedSpaces++
      mergedSpaces.set(id, { ...l })
      localSpaceIdMap.set(id, id)
      continue
    }

    const title = mergeScalar(
      baseSpace.title,
      l!.title,
      r!.title,
      conflictPreference,
      onConflict,
    )
    const icon = mergeScalar(
      baseSpace.icon,
      l!.icon,
      r!.icon,
      conflictPreference,
      onConflict,
    )
    const order = mergeScalar(
      baseSpace.order,
      l!.order,
      r!.order,
      conflictPreference,
      onConflict,
    )
    if (title.changed || icon.changed || order.changed) stats.updatedSpaces++
    mergedSpaces.set(id, {
      id,
      title: title.value,
      order: order.value,
      ...(icon.value !== undefined && { icon: icon.value }),
      ...(baseSpace.createdAt !== undefined && {
        createdAt: baseSpace.createdAt,
      }),
    })
    localSpaceIdMap.set(id, id)
    remoteSpaceIdMap.set(id, id)
  }

  const remoteAddedSpacesBySig = new Map<string, number[]>()
  const getSpaceAddedSignature = (space: Space) =>
    JSON.stringify([
      space.title,
      normalizeOptionalString(space.icon),
      space.order,
      space.createdAt ?? null,
    ])

  for (const r of remote.spaces) {
    if (baseSpaces.has(r.id)) continue
    const finalId =
      mergedSpaces.has(r.id) || deletedBaseSpaces.has(r.id)
        ? nextSpaceId++
        : r.id
    mergedSpaces.set(finalId, { ...r, id: finalId })
    remoteSpaceIdMap.set(r.id, finalId)
    const sig = getSpaceAddedSignature(r)
    const bucket = remoteAddedSpacesBySig.get(sig) ?? []
    bucket.push(finalId)
    remoteAddedSpacesBySig.set(sig, bucket)
    stats.addedSpaces++
  }

  for (const l of local.spaces) {
    if (baseSpaces.has(l.id)) continue
    const sig = getSpaceAddedSignature(l)
    const matchedBucket = remoteAddedSpacesBySig.get(sig)
    const matchedId = matchedBucket?.shift()
    if (matchedId !== undefined) {
      localSpaceIdMap.set(l.id, matchedId)
      continue
    }
    const finalId =
      mergedSpaces.has(l.id) || deletedBaseSpaces.has(l.id)
        ? nextSpaceId++
        : l.id
    mergedSpaces.set(finalId, { ...l, id: finalId })
    localSpaceIdMap.set(l.id, finalId)
    stats.addedSpaces++
  }

  const ensureSpace = (rawId: number, source: "local" | "remote"): number => {
    const mapped =
      source === "local"
        ? localSpaceIdMap.get(rawId)
        : remoteSpaceIdMap.get(rawId)
    if (mapped !== undefined && mergedSpaces.has(mapped)) return mapped
    if (mergedSpaces.has(rawId)) return rawId

    const deleted = deletedBaseSpaces.get(rawId)
    if (deleted) {
      deletedBaseSpaces.delete(rawId)
      mergedSpaces.set(rawId, deleted)
      localSpaceIdMap.set(rawId, rawId)
      remoteSpaceIdMap.set(rawId, rawId)
      stats.deletedSpaces = Math.max(0, stats.deletedSpaces - 1)
      onConflict()
      return rawId
    }

    const fallback = (source === "local" ? localSpaces : remoteSpaces).get(
      rawId,
    )
    if (fallback) {
      const finalId = mergedSpaces.has(rawId) ? nextSpaceId++ : rawId
      mergedSpaces.set(finalId, { ...fallback, id: finalId })
      if (source === "local") localSpaceIdMap.set(rawId, finalId)
      else remoteSpaceIdMap.set(rawId, finalId)
      return finalId
    }

    const first = mergedSpaces.values().next().value as Space | undefined
    if (first) return first.id
    const defaultId = nextSpaceId++
    mergedSpaces.set(defaultId, {
      id: defaultId,
      title: "My Collections",
      order: 1000,
      createdAt: Date.now(),
      icon: "StorefrontOutline",
    })
    return defaultId
  }

  // ------------------------------------------------------------------
  // 3. Collections：三方合并 + labelIds 集合三方合并 + 按需复活
  // ------------------------------------------------------------------
  const mergedCollections = new Map<number, Collection>()
  const deletedBaseCollections = new Map<number, Collection>()
  const localCollectionIdMap = new Map<number, number>()
  const remoteCollectionIdMap = new Map<number, number>()

  const mapLabelIds = (ids: number[], source: "local" | "remote") => {
    const map = source === "local" ? localLabelIdMap : remoteLabelIdMap
    return [
      ...new Set(
        ids
          .map((id) => map.get(id) ?? (mergedLabels.has(id) ? id : undefined))
          .filter(
            (id): id is number => id !== undefined && mergedLabels.has(id),
          ),
      ),
    ]
  }

  const mergeCollectionLabelIds = (
    baseIds: number[],
    localIds: number[],
    remoteIds: number[],
  ): { value: number[]; changed: boolean } => {
    const baseValid = new Set(baseIds.filter((id) => mergedLabels.has(id)))
    const localMapped = new Set(mapLabelIds(localIds, "local"))
    const remoteMapped = new Set(mapLabelIds(remoteIds, "remote"))

    const result = new Set<number>()
    for (const id of baseValid) {
      if (localMapped.has(id) && remoteMapped.has(id)) {
        result.add(id)
      }
    }
    for (const id of localMapped) {
      if (!baseValid.has(id)) result.add(id)
    }
    for (const id of remoteMapped) {
      if (!baseValid.has(id)) result.add(id)
    }

    const finalIds = [...result]
    return {
      value: finalIds,
      changed: !sameNumberSet([...baseValid], finalIds),
    }
  }

  for (const baseCol of base.collections) {
    const id = baseCol.id
    const l = localCollections.get(id)
    const r = remoteCollections.get(id)
    if (!l && !r) {
      stats.deletedCollections++
      continue
    }
    if (!l && r) {
      const rChanged =
        r.title !== baseCol.title ||
        r.spaceId !== baseCol.spaceId ||
        r.order !== baseCol.order ||
        !sameNumberSet(r.labelIds, baseCol.labelIds)
      if (!rChanged) {
        deletedBaseCollections.set(id, { ...r })
        stats.deletedCollections++
        continue
      }
      onConflict()
      stats.updatedCollections++
      const spaceId = ensureSpace(r.spaceId, "remote")
      mergedCollections.set(id, {
        ...r,
        spaceId,
        labelIds: mapLabelIds(r.labelIds, "remote"),
      })
      remoteCollectionIdMap.set(id, id)
      continue
    }
    if (l && !r) {
      const lChanged =
        l.title !== baseCol.title ||
        l.spaceId !== baseCol.spaceId ||
        l.order !== baseCol.order ||
        !sameNumberSet(l.labelIds, baseCol.labelIds)
      if (!lChanged) {
        deletedBaseCollections.set(id, { ...l })
        stats.deletedCollections++
        continue
      }
      onConflict()
      stats.updatedCollections++
      const spaceId = ensureSpace(l.spaceId, "local")
      mergedCollections.set(id, {
        ...l,
        spaceId,
        labelIds: mapLabelIds(l.labelIds, "local"),
      })
      localCollectionIdMap.set(id, id)
      continue
    }

    const title = mergeScalar(
      baseCol.title,
      l!.title,
      r!.title,
      conflictPreference,
      onConflict,
    )
    const spaceId = mergeParentId(
      baseCol.spaceId,
      l!.spaceId,
      r!.spaceId,
      localSpaceIdMap,
      remoteSpaceIdMap,
      onConflict,
      ensureSpace,
    )
    const order = mergeScalar(
      baseCol.order,
      l!.order,
      r!.order,
      conflictPreference,
      onConflict,
    )
    const labelIds = mergeCollectionLabelIds(
      baseCol.labelIds,
      l!.labelIds,
      r!.labelIds,
    )
    if (title.changed || spaceId.changed || order.changed || labelIds.changed) {
      stats.updatedCollections++
    }
    mergedCollections.set(id, {
      id,
      title: title.value,
      spaceId: spaceId.value,
      order: order.value,
      labelIds: labelIds.value,
      ...(baseCol.createdAt !== undefined && { createdAt: baseCol.createdAt }),
    })
    localCollectionIdMap.set(id, id)
    remoteCollectionIdMap.set(id, id)
  }

  const remoteAddedColsBySig = new Map<string, number[]>()
  const getCollectionAddedSignature = (
    col: Collection,
    spaceId: number,
    mappedLabels: number[],
  ) =>
    JSON.stringify([
      spaceId,
      col.title,
      col.order,
      [...mappedLabels].sort((a, b) => a - b),
      col.createdAt ?? null,
    ])

  for (const r of remote.collections) {
    if (baseCollections.has(r.id)) continue
    const spaceId = ensureSpace(r.spaceId, "remote")
    const mappedLabels = mapLabelIds(r.labelIds, "remote")
    const finalId =
      mergedCollections.has(r.id) || deletedBaseCollections.has(r.id)
        ? nextCollectionId++
        : r.id
    mergedCollections.set(finalId, {
      ...r,
      id: finalId,
      spaceId,
      labelIds: mappedLabels,
    })
    remoteCollectionIdMap.set(r.id, finalId)
    const sig = getCollectionAddedSignature(r, spaceId, mappedLabels)
    const bucket = remoteAddedColsBySig.get(sig) ?? []
    bucket.push(finalId)
    remoteAddedColsBySig.set(sig, bucket)
    stats.addedCollections++
  }

  for (const l of local.collections) {
    if (baseCollections.has(l.id)) continue
    const spaceId = ensureSpace(l.spaceId, "local")
    const mappedLabels = mapLabelIds(l.labelIds, "local")
    const sig = getCollectionAddedSignature(l, spaceId, mappedLabels)
    const matchedBucket = remoteAddedColsBySig.get(sig)
    const matchedId = matchedBucket?.shift()
    if (matchedId !== undefined) {
      localCollectionIdMap.set(l.id, matchedId)
      continue
    }
    const finalId =
      mergedCollections.has(l.id) || deletedBaseCollections.has(l.id)
        ? nextCollectionId++
        : l.id
    mergedCollections.set(finalId, {
      ...l,
      id: finalId,
      spaceId,
      labelIds: mappedLabels,
    })
    localCollectionIdMap.set(l.id, finalId)
    stats.addedCollections++
  }

  const ensureCollection = (
    rawId: number,
    source: "local" | "remote",
  ): number => {
    const mapped =
      source === "local"
        ? localCollectionIdMap.get(rawId)
        : remoteCollectionIdMap.get(rawId)
    if (mapped !== undefined && mergedCollections.has(mapped)) return mapped
    if (mergedCollections.has(rawId)) return rawId

    const deleted = deletedBaseCollections.get(rawId)
    if (deleted) {
      deletedBaseCollections.delete(rawId)
      const spaceId = ensureSpace(deleted.spaceId, source)
      mergedCollections.set(rawId, {
        ...deleted,
        spaceId,
        labelIds: mapLabelIds(deleted.labelIds, source),
      })
      localCollectionIdMap.set(rawId, rawId)
      remoteCollectionIdMap.set(rawId, rawId)
      stats.deletedCollections = Math.max(0, stats.deletedCollections - 1)
      onConflict()
      return rawId
    }

    const fallback = (
      source === "local" ? localCollections : remoteCollections
    ).get(rawId)
    if (fallback) {
      const spaceId = ensureSpace(fallback.spaceId, source)
      const finalId = mergedCollections.has(rawId) ? nextCollectionId++ : rawId
      mergedCollections.set(finalId, {
        ...fallback,
        id: finalId,
        spaceId,
        labelIds: mapLabelIds(fallback.labelIds, source),
      })
      if (source === "local") localCollectionIdMap.set(rawId, finalId)
      else remoteCollectionIdMap.set(rawId, finalId)
      return finalId
    }

    const firstCol = mergedCollections.values().next().value as
      Collection | undefined
    if (firstCol) return firstCol.id
    const defaultSpaceId = ensureSpace(
      mergedSpaces.values().next().value?.id ?? 1,
      source,
    )
    const defaultColId = nextCollectionId++
    mergedCollections.set(defaultColId, {
      id: defaultColId,
      title: "Recovered",
      spaceId: defaultSpaceId,
      order: 1000,
      labelIds: [],
      createdAt: Date.now(),
    })
    return defaultColId
  }

  // ------------------------------------------------------------------
  // 4. Cards：三方合并 + 新增卡片分配新 ID & 防重
  // ------------------------------------------------------------------
  const cardDrafts: CardDraft[] = []
  const usedCardIds = new Set<number>()

  for (const baseCard of base.cards) {
    const id = baseCard.id
    const l = localCards.get(id)
    const r = remoteCards.get(id)
    const baseFavUrl = baseCard.faviconId
      ? baseFaviconUrls.get(baseCard.faviconId)
      : undefined
    const lFavUrl = l?.faviconId ? localFaviconUrls.get(l.faviconId) : undefined
    const rFavUrl = r?.faviconId
      ? remoteFaviconUrls.get(r.faviconId)
      : undefined

    if (!l && !r) {
      stats.deletedCards++
      continue
    }
    if (!l && r) {
      const rChanged =
        r.title !== baseCard.title ||
        r.url !== baseCard.url ||
        normalizeOptionalString(r.description) !==
          normalizeOptionalString(baseCard.description) ||
        r.collectionId !== baseCard.collectionId ||
        r.order !== baseCard.order ||
        normalizeOptionalString(rFavUrl) !== normalizeOptionalString(baseFavUrl)
      if (!rChanged) {
        stats.deletedCards++
        continue
      }
      onConflict()
      stats.updatedCards++
      usedCardIds.add(id)
      cardDrafts.push({
        id,
        title: r.title,
        url: r.url,
        description: r.description ?? "",
        collectionId: ensureCollection(r.collectionId, "remote"),
        order: r.order,
        createdAt: r.createdAt,
        faviconUrl: rFavUrl,
      })
      continue
    }
    if (l && !r) {
      const lChanged =
        l.title !== baseCard.title ||
        l.url !== baseCard.url ||
        normalizeOptionalString(l.description) !==
          normalizeOptionalString(baseCard.description) ||
        l.collectionId !== baseCard.collectionId ||
        l.order !== baseCard.order ||
        normalizeOptionalString(lFavUrl) !== normalizeOptionalString(baseFavUrl)
      if (!lChanged) {
        stats.deletedCards++
        continue
      }
      onConflict()
      stats.updatedCards++
      usedCardIds.add(id)
      cardDrafts.push({
        id,
        title: l.title,
        url: l.url,
        description: l.description ?? "",
        collectionId: ensureCollection(l.collectionId, "local"),
        order: l.order,
        createdAt: l.createdAt,
        faviconUrl: lFavUrl,
      })
      continue
    }

    const title = mergeScalar(
      baseCard.title,
      l!.title,
      r!.title,
      conflictPreference,
      onConflict,
    )
    const url = mergeScalar(
      baseCard.url,
      l!.url,
      r!.url,
      conflictPreference,
      onConflict,
    )
    const description = mergeScalar(
      baseCard.description ?? "",
      l!.description ?? "",
      r!.description ?? "",
      conflictPreference,
      onConflict,
    )
    const collectionId = mergeParentId(
      baseCard.collectionId,
      l!.collectionId,
      r!.collectionId,
      localCollectionIdMap,
      remoteCollectionIdMap,
      onConflict,
      ensureCollection,
    )
    const order = mergeScalar(
      baseCard.order,
      l!.order,
      r!.order,
      conflictPreference,
      onConflict,
    )
    const faviconUrl = mergeScalar(
      baseFavUrl,
      lFavUrl,
      rFavUrl,
      conflictPreference,
      onConflict,
    )
    if (
      title.changed ||
      url.changed ||
      description.changed ||
      collectionId.changed ||
      order.changed ||
      faviconUrl.changed
    ) {
      stats.updatedCards++
    }
    usedCardIds.add(id)
    cardDrafts.push({
      id,
      title: title.value,
      url: url.value,
      description: description.value,
      collectionId: collectionId.value,
      order: order.value,
      createdAt: baseCard.createdAt,
      faviconUrl: faviconUrl.value,
    })
  }

  const remoteAddedCardsByKey = new Map<string, CardDraft[]>()
  for (const r of remote.cards) {
    if (baseCards.has(r.id)) continue
    const collectionId = ensureCollection(r.collectionId, "remote")
    const finalId = usedCardIds.has(r.id) ? nextCardId++ : r.id
    usedCardIds.add(finalId)
    const draft: CardDraft = {
      id: finalId,
      title: r.title,
      url: r.url,
      description: r.description ?? "",
      collectionId,
      order: r.order,
      createdAt: r.createdAt,
      faviconUrl: r.faviconId ? remoteFaviconUrls.get(r.faviconId) : undefined,
    }
    const key = JSON.stringify([collectionId, r.url, r.title])
    const bucket = remoteAddedCardsByKey.get(key) ?? []
    bucket.push(draft)
    remoteAddedCardsByKey.set(key, bucket)
    cardDrafts.push(draft)
    stats.addedCards++
  }

  for (const l of local.cards) {
    if (baseCards.has(l.id)) continue
    const collectionId = ensureCollection(l.collectionId, "local")
    const lDesc = l.description ?? ""
    const lFavUrl = l.faviconId ? localFaviconUrls.get(l.faviconId) : undefined
    const key = JSON.stringify([collectionId, l.url, l.title])
    const candidates = remoteAddedCardsByKey.get(key)
    if (candidates && candidates.length > 0) {
      const exactIdx = candidates.findIndex(
        (c) =>
          c.description === lDesc &&
          normalizeOptionalString(c.faviconUrl) ===
            normalizeOptionalString(lFavUrl),
      )
      if (exactIdx !== -1) {
        candidates.splice(exactIdx, 1)
        continue
      }
      const target = candidates.shift()!
      if (lDesc !== target.description) {
        if (!target.description) {
          target.description = lDesc
        } else if (lDesc) {
          onConflict()
          if (conflictPreference === "local") {
            target.description = lDesc
          }
        }
      }
      const rFavNorm = normalizeOptionalString(target.faviconUrl)
      const lFavNorm = normalizeOptionalString(lFavUrl)
      if (lFavNorm !== rFavNorm) {
        if (!rFavNorm) {
          target.faviconUrl = lFavUrl
        } else if (lFavNorm) {
          onConflict()
          if (conflictPreference === "local") {
            target.faviconUrl = lFavUrl
          }
        }
      }
      continue
    }
    const finalId = usedCardIds.has(l.id) ? nextCardId++ : l.id
    usedCardIds.add(finalId)
    cardDrafts.push({
      id: finalId,
      title: l.title,
      url: l.url,
      description: lDesc,
      collectionId,
      order: l.order,
      createdAt: l.createdAt,
      faviconUrl: lFavUrl,
    })
    stats.addedCards++
  }

  // ------------------------------------------------------------------
  // 5. 重建去重 Favicons 并校验最终数据结构
  // ------------------------------------------------------------------
  const { cards, favicons } = rebuildFaviconsAndCards(cardDrafts, [
    remote,
    base,
    local,
  ])

  const merged: SyncData = {
    spaces: [...mergedSpaces.values()].sort(
      (a, b) => a.order - b.order || a.id - b.id,
    ),
    collections: [...mergedCollections.values()].sort(
      (a, b) => a.spaceId - b.spaceId || a.order - b.order || a.id - b.id,
    ),
    labels: [...mergedLabels.values()].sort((a, b) => a.id - b.id),
    cards,
    favicons,
  }
  validateSyncData(merged)

  return {
    mode: "three-way",
    merged,
    stats,
    hasFieldConflicts: stats.fieldConflicts > 0,
  }
}
