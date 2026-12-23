import { describe, expect, it } from "vitest"
import type { SyncData } from "@/type"
import {
  getChangedSyncTables,
  hasPartialPatchDivergence,
} from "@/sync/syncDiff"

const createSample = (): SyncData => ({
  spaces: [{ id: 1, title: "Work", order: 1000, icon: "StorefrontOutline" }],
  collections: [
    { id: 10, title: "Docs", spaceId: 1, order: 1000, labelIds: [1] },
  ],
  labels: [{ id: 1, title: "Dev", color: "#3B82F6" }],
  cards: [
    {
      id: 100,
      title: "MDN",
      url: "https://developer.mozilla.org",
      order: 1000,
      collectionId: 10,
      faviconId: 1,
    },
  ],
  favicons: [{ id: 1, url: "https://developer.mozilla.org/favicon.ico" }],
})

const coreTables = ["spaces", "collections", "cards"] as const

describe("getChangedSyncTables", () => {
  it("returns full payload when base snapshot is missing", () => {
    const current = createSample()
    expect(getChangedSyncTables(current, null)).toStrictEqual(current)
  })

  it.each(coreTables)(
    "bundles all core tables after a change to %s alone",
    (table) => {
      const base = createSample()
      const current = structuredClone(base)
      current[table][0].title = "Renamed"

      expect(getChangedSyncTables(current, base)).toStrictEqual({
        spaces: current.spaces,
        collections: current.collections,
        cards: current.cards,
      })
    },
  )

  it("uploads only favicons when core relational tables are unchanged", () => {
    const base = createSample()
    const current = structuredClone(base)
    current.favicons.push({ id: 2, url: "https://example.com/favicon.ico" })

    expect(getChangedSyncTables(current, base)).toStrictEqual({
      favicons: current.favicons,
    })
  })

  it("includes emptied tables so remote files get updated to empty array", () => {
    const base = createSample()
    const current = structuredClone(base)
    current.labels = []

    expect(getChangedSyncTables(current, base)).toStrictEqual({ labels: [] })
  })

  it("returns empty object when no table changed", () => {
    const base = createSample()
    expect(getChangedSyncTables(structuredClone(base), base)).toStrictEqual({})
  })
})

describe("hasPartialPatchDivergence", () => {
  it.each(coreTables)(
    "detects concurrent edits to omitted %s after a labels PATCH",
    (table) => {
      const local = createSample()
      const remote = structuredClone(local)
      const patch = { labels: local.labels }

      expect(hasPartialPatchDivergence(patch, remote, local)).toBe(false)
      remote[table][0].title = "Edited By Other Device"
      expect(hasPartialPatchDivergence(patch, remote, local)).toBe(true)
    },
  )
})
