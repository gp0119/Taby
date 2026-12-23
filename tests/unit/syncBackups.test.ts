import "fake-indexeddb/auto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import dataManager from "@/db"
import { db } from "@/db/database"
import { createGistManager } from "@/sync/gistManager"
import syncManager from "@/sync/syncManager"
import type { SyncTargets } from "@/sync/syncProvider"
import { createWebdavManager } from "@/sync/webdavManager"
import { useMemoryLocalStorage } from "../helpers/memory-storage"
import { MockWebdavServer } from "../helpers/mock-sync-server"

useMemoryLocalStorage()

const path = "/taby/taby-sync.json"
let server: MockWebdavServer
let targets: SyncTargets

beforeEach(async () => {
  server = new MockWebdavServer()
  await server.start()
  const provider = createWebdavManager(
    {
      protocol: "http",
      host: "127.0.0.1",
      port: String(server.port),
      folder: "taby",
      filename: "taby-sync.json",
    },
    { username: "", password: "" },
  )
  targets = {
    primary: { type: "webdav", provider, canUpload: true, canDownload: true },
    backups: [],
  }
  await dataManager.importData({
    spaces: [{ id: 1, title: "Work", order: 1 }],
    collections: [{ id: 1, title: "Docs", spaceId: 1, order: 1, labelIds: [] }],
    cards: [
      {
        id: 1,
        title: "Page",
        url: "https://example.com/",
        collectionId: 1,
        order: 1,
        description: "Old",
        faviconId: 1,
      },
    ],
    labels: [{ id: 1, title: "Dev", color: "#111111" }],
    favicons: [{ id: 1, url: "https://example.com/favicon.ico" }],
  })
  server.seedFile(path, JSON.stringify(await dataManager.getUploadData()))
  await provider.commitSyncedRemoteState(undefined, "mock-etag-1")
})

afterEach(async () => {
  vi.restoreAllMocks()
  await server.stop()
})

it.each([true, false])(
  "uses PUT metadata and falls back to PROPFIND only without ETag (etag=%s)",
  async (sendEtag) => {
    server.sendPutEtag = sendEtag
    await syncManager.uploadAll(targets)
    expect(server.getPutCount(path)).toBe(1)
    expect(server.statCount).toBe(sendEtag ? 1 : 2)
    const provider = targets.primary.provider
    expect(await provider.getLastEtag()).toBe("mock-etag-2")
    expect(await provider.getLastRemoteUpdatedAt()).toBe(
      new Date(server.getFile(path)!.lastmod).toISOString(),
    )
    expect(await provider.fetchRemoteMeta()).toEqual({ notModified: true })
    expect(server.getReadCount(path)).toBe(0)
  },
)

it("backs up changed tables independently, catches up after failure and repairs divergent files", async () => {
  const types = ["github", "gitee"] as const
  targets.backups = types.map((type) => ({
    type,
    canUpload: true,
    canDownload: true,
    provider: createGistManager({ type, accessToken: "test", gistId: type }),
  }))
  const files: Record<string, Record<string, { content: string }>> = {
    github: {},
    gitee: {},
  }
  const patches: Record<string, string[][]> = { github: [], gitee: [] }
  let failGitee = false
  const fetchLocal = globalThis.fetch
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (new URL(url).hostname === "127.0.0.1") return fetchLocal(url, init)
    const type = new URL(url).pathname.split("/").pop()!
    const patch = JSON.parse(String(init.body)).files
    patches[type].push(Object.keys(patch))
    if (type === "gitee" && failGitee)
      return new Response(null, { status: 503 })
    Object.assign(files[type], patch)
    return Response.json(
      { files: files[type] },
      { headers: { ETag: '"v' + patches[type].length + '"' } },
    )
  })
  const upload = async () => {
    await syncManager.markDirty()
    return (await syncManager.uploadImmediate(false, targets))!.backups
  }
  const full = ["spaces", "collections", "labels", "cards", "favicons"]
  const core = ["spaces", "collections", "cards"]
  await upload()
  await db.cards.update(1, { description: "New" })
  await upload()
  for (const type of types) expect(patches[type]).toEqual([full, core])
  expect(server.statCount).toBe(2)
  expect(server.getPutCount(path)).toBe(2)

  vi.spyOn(console, "warn").mockImplementation(() => {})
  failGitee = true
  await db.labels.clear()
  expect((await upload()).map((result) => result.success)).toEqual([
    true,
    false,
  ])
  failGitee = false
  await db.cards.update(1, { description: "Newer" })
  await upload()
  expect(patches.github.at(-1)).toEqual(core)
  expect(patches.gitee.at(-1)).toEqual([
    "spaces",
    "collections",
    "labels",
    "cards",
  ])

  delete files.github.favicons
  await db.cards.update(1, { description: "Latest" })
  await upload()
  expect(patches.github.slice(-2)).toEqual([core, full])
  expect(patches.gitee.at(-1)).toEqual(core)
  expect(files.github).toEqual(files.gitee)

  const counts = types.map((type) => patches[type].length)
  expect(await upload()).toMatchObject([
    { success: true, targetId: "github" },
    { success: true, targetId: "gitee" },
  ])
  expect(types.map((type) => patches[type].length)).toEqual(counts)
  targets.backups[1].targetChanged = true
  failGitee = true
  expect((await upload()).map((result) => result.success)).toEqual([
    true,
    false,
  ])
  expect(patches.gitee.at(-1)).toEqual(full)
})
