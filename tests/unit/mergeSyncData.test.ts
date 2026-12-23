import { describe, expect, it } from "vitest"
import type { SyncData } from "@/type"
import {
  mergeSyncData,
  shouldAllowAutoMerge,
  wouldMergeEmptyAllSpaces,
} from "@/sync/mergeSyncData"

const createBase = (): SyncData => ({
  spaces: [
    { id: 1, title: "Work", order: 1000, icon: "StorefrontOutline" },
    { id: 2, title: "Personal", order: 2000, icon: "HomeOutline" },
  ],
  collections: [
    { id: 10, title: "Docs", spaceId: 1, order: 1000, labelIds: [1] },
    { id: 11, title: "Reading", spaceId: 2, order: 1000, labelIds: [] },
  ],
  labels: [
    { id: 1, title: "Dev", color: "#3B82F6" },
    { id: 2, title: "News", color: "#22C55E" },
  ],
  cards: [
    {
      id: 100,
      title: "MDN",
      url: "https://developer.mozilla.org",
      description: "Web docs",
      collectionId: 10,
      order: 1000,
      faviconId: 1,
    },
    {
      id: 101,
      title: "GitHub",
      url: "https://github.com",
      description: "Code",
      collectionId: 10,
      order: 2000,
      faviconId: 2,
    },
  ],
  favicons: [
    { id: 1, url: "https://developer.mozilla.org/favicon.ico" },
    { id: 2, url: "https://github.com/favicon.ico" },
  ],
})

const clone = <T>(value: T): T => structuredClone(value)

describe("mergeSyncData", () => {
  it("merges concurrent additions with colliding auto-increment IDs cleanly", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    // 两端新建的分组和卡片都发生 ID 碰撞，并各自移入一张已有卡片。
    const additions = [
      { data: local, name: "local", movedCard: local.cards[0] },
      { data: remote, name: "remote", movedCard: remote.cards[1] },
    ]
    for (const { data, name, movedCard } of additions) {
      data.collections.push({
        id: 12,
        title: name,
        spaceId: 1,
        order: 2000,
        labelIds: [],
      })
      movedCard.collectionId = 12
      data.cards.push({
        id: 102,
        title: name,
        url: `https://${name}.example.com`,
        collectionId: 12,
        order: 3000,
      })
    }

    const result = mergeSyncData({ base, local, remote })

    expect(result.mode).toBe("three-way")
    expect(result.hasFieldConflicts).toBe(false)
    expect(result.merged.cards).toHaveLength(4)
    expect(new Set(result.merged.cards.map((c) => c.id)).size).toBe(4)
    for (const { name, movedCard } of additions) {
      const parent = result.merged.collections.find((c) => c.title === name)!
      const cards = result.merged.cards.filter(
        (c) => c.collectionId === parent.id,
      )
      expect(cards.map((c) => c.url).sort()).toEqual(
        [movedCard.url, `https://${name}.example.com`].sort(),
      )
    }
  })

  it("handles delete on one side and non-overlapping field edits cleanly", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    // 本地删掉 101，修改 100 的 description
    local.cards = local.cards.filter((c) => c.id !== 101)
    local.cards[0].description = "Updated local description"

    // 远端修改 100 的 title，并往分组 11 新增卡片
    remote.cards[0].title = "MDN Web Docs"
    remote.cards.push({
      id: 102,
      title: "HN",
      url: "https://news.ycombinator.com",
      description: "",
      collectionId: 11,
      order: 1000,
    })

    const result = mergeSyncData({ base, local, remote })

    expect(result.hasFieldConflicts).toBe(false)
    expect(result.stats.deletedCards).toBe(1)
    expect(result.stats.addedCards).toBe(1)
    expect(result.merged.cards).toHaveLength(2)

    const mdn = result.merged.cards.find((c) => c.id === 100)!
    expect(mdn.title).toBe("MDN Web Docs")
    expect(mdn.description).toBe("Updated local description")
    expect(result.merged.cards.some((c) => c.id === 101)).toBe(false)
    expect(result.merged.cards.find((c) => c.id === 102)).toMatchObject({
      url: "https://news.ycombinator.com",
      collectionId: 11,
    })
  })

  it.each(["local", "remote"] as const)(
    "keeps the old collection deleted after %s moves its last card",
    (side) => {
      const base = createBase()
      base.cards = [base.cards[0]]
      const local = clone(base)
      const remote = clone(base)
      const moving = side === "local" ? local : remote
      const editing = side === "local" ? remote : local
      moving.cards[0].collectionId = 11
      moving.collections = moving.collections.filter((c) => c.id !== 10)
      editing.cards[0].title = "MDN Web Docs"

      const result = mergeSyncData({ base, local, remote })
      expect(result.merged.collections.map((c) => c.id)).toEqual([11])
      expect(result.merged.cards[0]).toMatchObject({
        id: 100,
        collectionId: 11,
        title: "MDN Web Docs",
      })
      expect(result.stats.deletedCollections).toBe(1)
      expect(shouldAllowAutoMerge(result, local, remote)).toBe(true)
    },
  )

  it.each(["local", "remote"] as const)(
    "keeps the old space deleted after %s moves its last collection",
    (side) => {
      const base = createBase()
      const local = clone(base)
      const remote = clone(base)
      const moving = side === "local" ? local : remote
      const editing = side === "local" ? remote : local
      moving.collections[0].spaceId = 2
      moving.spaces = moving.spaces.filter((s) => s.id !== 1)
      editing.spaces[1].title = "Renamed"

      const result = mergeSyncData({ base, local, remote })
      expect(result.merged.spaces).toMatchObject([{ id: 2, title: "Renamed" }])
      expect(result.merged.collections.find((c) => c.id === 10)?.spaceId).toBe(
        2,
      )
      expect(result.stats.deletedSpaces).toBe(1)
      expect(shouldAllowAutoMerge(result, local, remote)).toBe(true)
    },
  )

  it.each([
    ["identical edits", "Local", undefined, "Local", false],
    ["default preference", "Remote", undefined, "Local", true],
    ["remote preference", "Remote", "remote", "Remote", true],
  ] as const)(
    "merges same-field edits with %s",
    (_, title, conflictPreference, expected, conflict) => {
      const base = createBase()
      const local = clone(base)
      const remote = clone(base)
      local.cards[0].title = "Local"
      remote.cards[0].title = title
      const result = mergeSyncData({ base, local, remote, conflictPreference })
      expect(result.merged.cards.find((c) => c.id === 100)?.title).toBe(
        expected,
      )
      expect(result.hasFieldConflicts).toBe(conflict)
      expect(result.stats.fieldConflicts).toBe(conflict ? 1 : 0)
      expect(shouldAllowAutoMerge(result, local, remote)).toBe(!conflict)
    },
  )

  it("keeps modified entity on delete-vs-edit conflict", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    local.cards = local.cards.filter((c) => c.id !== 101)
    remote.cards.find((c) => c.id === 101)!.title = "GitHub Enterprise"

    const result = mergeSyncData({ base, local, remote })

    expect(result.hasFieldConflicts).toBe(true)
    expect(result.merged.cards.find((c) => c.id === 101)?.title).toBe(
      "GitHub Enterprise",
    )
  })

  it.each(["adds", "moves"] as const)(
    "restores a deleted collection and space if the other side %s a card there",
    (action) => {
      const base = createBase()
      const local = clone(base)
      const remote = clone(base)

      // 本地删掉 Space 2 及其中 Collection 11
      local.spaces = local.spaces.filter((s) => s.id !== 2)
      local.collections = local.collections.filter((c) => c.id !== 11)

      if (action === "adds") {
        remote.cards.push({
          id: 102,
          title: "Saved Article",
          url: "https://article.example.com",
          collectionId: 11,
          order: 1000,
        })
      } else {
        remote.cards[0].collectionId = 11
      }

      const result = mergeSyncData({ base, local, remote })

      expect(result.hasFieldConflicts).toBe(true)
      expect(result.merged.spaces.some((s) => s.id === 2)).toBe(true)
      expect(result.merged.collections.find((c) => c.id === 11)?.spaceId).toBe(
        2,
      )
      const card = remote.cards.find((c) => c.collectionId === 11)!
      expect(
        result.merged.cards.find((c) => c.url === card.url)?.collectionId,
      ).toBe(11)
    },
  )

  it("merges collection labelIds with 3-way set merge and deduplicates newly added labels by title", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    // 两端各自新建同名标签 "Urgent"（id 都为 3），并添加到分组 10
    local.labels.push({ id: 3, title: "Urgent", color: "#EF4444" })
    local.collections[0].labelIds = [1, 3]
    remote.labels.push({ id: 3, title: "Urgent", color: "#F97316" })
    remote.collections[0].labelIds = [1, 2, 3]

    const result = mergeSyncData({ base, local, remote })

    const urgentLabels = result.merged.labels.filter(
      (l) => l.title === "Urgent",
    )
    expect(urgentLabels).toHaveLength(1)
    const col10 = result.merged.collections.find((c) => c.id === 10)!
    expect([...col10.labelIds].sort((a, b) => a - b)).toStrictEqual(
      [1, 2, urgentLabels[0].id].sort((a, b) => a - b),
    )
  })

  it("preserves a label removal alongside a concurrent label addition", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)
    local.collections[0].labelIds = []
    remote.collections[0].labelIds.push(2)

    const result = mergeSyncData({ base, local, remote })
    expect(result.merged.collections[0].labelIds).toEqual([2])
    expect(result.hasFieldConflicts).toBe(false)
  })

  it("deduplicates favicons by url across local and remote additions", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    local.favicons.push({ id: 3, url: "https://shared.example.com/icon.png" })
    local.cards.push({
      id: 102,
      title: "Page A",
      url: "https://shared.example.com/a",
      description: "",
      collectionId: 10,
      order: 3000,
      faviconId: 3,
    })

    remote.favicons.push({ id: 9, url: "https://shared.example.com/icon.png" })
    remote.cards.push({
      id: 102,
      title: "Page B",
      url: "https://shared.example.com/b",
      description: "",
      collectionId: 10,
      order: 3000,
      faviconId: 9,
    })

    const result = mergeSyncData({ base, local, remote })

    const sharedIcons = result.merged.favicons.filter(
      (f) => f.url === "https://shared.example.com/icon.png",
    )
    expect(sharedIcons).toHaveLength(1)
    const cardA = result.merged.cards.find(
      (c) => c.url === "https://shared.example.com/a",
    )!
    const cardB = result.merged.cards.find(
      (c) => c.url === "https://shared.example.com/b",
    )!
    expect(cardA.faviconId).toBe(sharedIcons[0].id)
    expect(cardB.faviconId).toBe(sharedIcons[0].id)
  })

  it("falls back to union merge without Base snapshot and deduplicates by title/url", () => {
    const remote = createBase()
    const local: SyncData = {
      spaces: [
        { id: 1, title: "Work", order: 1000, icon: "StorefrontOutline" },
        { id: 2, title: "Side Project", order: 2000, icon: "RocketOutline" },
      ],
      collections: [
        { id: 1, title: "Docs", spaceId: 1, order: 1000, labelIds: [1] },
        { id: 2, title: "Ideas", spaceId: 2, order: 1000, labelIds: [] },
      ],
      labels: [{ id: 1, title: "Dev", color: "#3B82F6" }],
      cards: [
        // 同 URL 应去重
        {
          id: 1,
          title: "MDN Duplicate",
          url: "https://developer.mozilla.org",
          description: "",
          collectionId: 1,
          order: 1000,
        },
        // 同分组新 URL 应保留
        {
          id: 2,
          title: "Vite",
          url: "https://vite.dev",
          description: "",
          collectionId: 1,
          order: 2000,
        },
        // 新空间新分组卡片应保留并重映射外键
        {
          id: 3,
          title: "Taby",
          url: "https://taby.app",
          description: "",
          collectionId: 2,
          order: 1000,
        },
      ],
      favicons: [],
    }

    const result = mergeSyncData({ base: null, local, remote })

    expect(result.mode).toBe("union")
    expect(shouldAllowAutoMerge(result, local, remote)).toBe(false)
    expect(result.merged.spaces).toHaveLength(3)
    expect(result.merged.labels).toHaveLength(2)
    expect(result.merged.collections).toHaveLength(3)
    expect(result.merged.cards).toHaveLength(4)
    expect(result.merged.cards.some((c) => c.url === "https://vite.dev")).toBe(
      true,
    )
    expect(result.merged.cards.some((c) => c.url === "https://taby.app")).toBe(
      true,
    )
  })

  it("blocks silent auto-merge when concurrent deletions would empty all spaces", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    // 设备 1 删除 Space 1，设备 2 删除 Space 2
    local.spaces = local.spaces.filter((s) => s.id !== 1)
    local.collections = local.collections.filter((c) => c.spaceId !== 1)
    local.cards = local.cards.filter((c) => c.collectionId !== 10)

    remote.spaces = remote.spaces.filter((s) => s.id !== 2)
    remote.collections = remote.collections.filter((c) => c.spaceId !== 2)

    const result = mergeSyncData({ base, local, remote })
    expect(result.mode).toBe("three-way")
    expect(result.hasFieldConflicts).toBe(false)
    expect(result.merged.spaces).toHaveLength(0)
    expect(wouldMergeEmptyAllSpaces(result, local, remote)).toBe(true)
    expect(shouldAllowAutoMerge(result, local, remote)).toBe(false)
  })

  it("deduplicates identical newly added space, collection, and cards on upload retry", () => {
    const base = createBase()
    const local = clone(base)
    local.spaces.push({
      id: 3,
      title: "New Space",
      order: 3000,
      icon: "RocketOutline",
      createdAt: 1700000000000,
    })
    local.collections.push({
      id: 12,
      title: "New Collection",
      spaceId: 3,
      order: 1000,
      labelIds: [1],
      createdAt: 1700000000100,
    })
    local.cards.push({
      id: 102,
      title: "Retry Card",
      url: "https://retry.example.com",
      description: "retry note",
      collectionId: 12,
      order: 1000,
    })

    // 模拟 PATCH 服务端已成功但客户端丢响应后重试：远端与本地包含完全相同的新增实体
    const remote = clone(local)
    const result = mergeSyncData({ base, local, remote })

    expect(result.hasFieldConflicts).toBe(false)
    expect(result.merged.spaces).toHaveLength(3)
    expect(result.merged.collections).toHaveLength(3)
    expect(result.merged.cards).toHaveLength(3)
  })

  it.each([
    ["", "local", "Local note", false],
    ["Remote note", "local", "Local note", true],
    ["Remote note", "remote", "Remote note", true],
  ] as const)(
    "deduplicates new cards with remote description %j, preferring %s",
    (description, conflictPreference, expected, conflict) => {
      const base = createBase()
      const local = clone(base)
      const remote = clone(base)
      const card = {
        title: "Vite",
        url: "https://vite.dev",
        collectionId: 10,
        order: 3000,
      }
      local.cards.push({ ...card, id: 102, description: "Local note" })
      remote.cards.push({ ...card, id: 202, description })
      const result = mergeSyncData({ base, local, remote, conflictPreference })
      expect(result.hasFieldConflicts).toBe(conflict)
      expect(
        result.merged.cards.filter((c) => c.url === card.url),
      ).toMatchObject([{ description: expected }])
    },
  )

  it.each(["local", "remote"] as const)(
    "prefers the %s destination when both sides move a card and delete its collection",
    (conflictPreference) => {
      const base = createBase()
      base.collections.push({
        id: 12,
        title: "Target C",
        spaceId: 1,
        order: 2000,
        labelIds: [],
      })
      const move = (collectionId: number) => ({
        ...base,
        collections: base.collections.filter((c) => c.id !== 10),
        cards: [{ ...base.cards[0], collectionId }],
      })
      const result = mergeSyncData({
        base,
        local: move(11),
        remote: move(12),
        conflictPreference,
      })
      expect(result.hasFieldConflicts).toBe(true)
      expect(result.merged.cards.find((c) => c.id === 100)?.collectionId).toBe(
        conflictPreference === "local" ? 11 : 12,
      )
    },
  )

  it.each(["local", "remote"] as const)(
    "prefers the %s destination when both sides move a collection and delete its space",
    (conflictPreference) => {
      const base = createBase()
      base.spaces.push({ id: 3, title: "Archive", order: 3000 })
      const move = (spaceId: number) => ({
        ...base,
        spaces: base.spaces.filter((s) => s.id !== 2),
        collections: base.collections.map((c) =>
          c.id === 11 ? { ...c, spaceId } : c,
        ),
      })
      const result = mergeSyncData({
        base,
        local: move(1),
        remote: move(3),
        conflictPreference,
      })
      expect(result.hasFieldConflicts).toBe(true)
      expect(result.merged.collections.find((c) => c.id === 11)?.spaceId).toBe(
        conflictPreference === "local" ? 1 : 3,
      )
    },
  )

  it("preserves local description and favicon in union merge when remote card omits them", () => {
    const remote = createBase()
    remote.cards = [
      {
        id: 100,
        title: "Vite",
        url: "https://vite.dev",
        description: "",
        collectionId: 10,
        order: 1000,
      },
    ]
    remote.favicons = []

    const local = clone(remote)
    local.favicons = [{ id: 1, url: "https://vite.dev/logo.svg" }]
    local.cards = [
      {
        id: 1,
        title: "Vite",
        url: "https://vite.dev",
        description: "Local union note",
        collectionId: 10,
        order: 1000,
        faviconId: 1,
      },
    ]

    const result = mergeSyncData({ base: null, local, remote })
    expect(result.mode).toBe("union")
    expect(result.merged.cards).toHaveLength(1)
    expect(result.merged.cards[0].description).toBe("Local union note")
    expect(result.merged.favicons).toHaveLength(1)
    expect(result.merged.cards[0].faviconId).toBe(result.merged.favicons[0].id)
    expect(result.merged.favicons[0].url).toBe("https://vite.dev/logo.svg")
  })

  it("does not collide newly added card dedup keys when url or title contains ::", () => {
    const base = createBase()
    const local = clone(base)
    const remote = clone(base)

    // "a::b" + "c" vs "a" + "b::c" 用字符串拼接会撞键，用 JSON.stringify 不会碰撞
    remote.cards.push({
      id: 201,
      title: "c",
      url: "https://example.com/a::b",
      description: "",
      collectionId: 10,
      order: 3000,
    })
    local.cards.push({
      id: 201,
      title: "b::c",
      url: "https://example.com/a",
      description: "",
      collectionId: 10,
      order: 3000,
    })

    const result = mergeSyncData({ base, local, remote })
    expect(result.merged.cards).toHaveLength(4)
    expect(
      result.merged.cards.some((c) => c.url === "https://example.com/a::b"),
    ).toBe(true)
    expect(
      result.merged.cards.some((c) => c.url === "https://example.com/a"),
    ).toBe(true)
  })
})
