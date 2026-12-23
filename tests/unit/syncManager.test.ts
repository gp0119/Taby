import "fake-indexeddb/auto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { db } from "@/db/database"
import dataManager from "@/db"
import { getDirtyToken } from "@/sync/dirtyStorage"
import { createGistManager } from "@/sync/gistManager"
import {
  getSyncBaseSnapshot,
  saveSyncBaseSnapshot,
} from "@/sync/syncBaseStorage"
import { SyncPartialPatchDivergedError } from "@/sync/syncDiff"
import syncManager, { SyncConflictCancelledError } from "@/sync/syncManager"
import * as syncProvider from "@/sync/syncProvider"
import type { SyncTargets } from "@/sync/syncProvider"
import { useMemoryLocalStorage } from "../helpers/memory-storage"

const version = { updatedAt: "2026-12-15T10:00:00Z", etag: '"v1"' }

// 使用真实的 Dexie 读写、快照和 dirty 标记，只替换远端请求。
async function prepareUpload() {
  const provider = createGistManager({
    type: "github",
    gistId: "test",
    accessToken: "",
  })
  const targets: SyncTargets = {
    primary: { type: "github", provider, canUpload: true, canDownload: true },
    backups: [],
  }
  const fetchMeta = vi
    .spyOn(provider, "fetchRemoteMeta")
    .mockResolvedValue({ notModified: true })
  const upload = vi.spyOn(provider, "uploadData").mockResolvedValue("test")
  await dataManager.importData({
    spaces: [{ id: 1, title: "Work", order: 1000 }],
    collections: [],
    cards: [],
    labels: [],
    favicons: [],
  })
  const base = await dataManager.getUploadData()
  await provider.commitSyncedRemoteState(version.updatedAt, version.etag)
  await saveSyncBaseSnapshot(provider.getTargetKey(), base, version)
  await db.labels.add({ id: 1, title: "First", color: "#111111" })
  const token = await syncManager.markDirty()
  return { targets, provider, fetchMeta, upload, token, base }
}

describe("syncManager.uploadImmediate", () => {
  useMemoryLocalStorage()

  afterEach(() => {
    syncManager.setConflictHandler(undefined)
    vi.restoreAllMocks()
  })

  it.each(["github", "webdav"] as const)(
    "throttles %s checks for two minutes without flushing pending edits on 304",
    async (type) => {
      const { targets, fetchMeta, upload, token } = await prepareUpload()
      targets.primary.type = type
      vi.spyOn(syncProvider, "getSyncTargetsAsync").mockResolvedValue(targets)
      const now = vi.spyOn(Date, "now").mockReturnValue(1700000000000)
      await syncManager.autoDownload()
      now.mockReturnValue(1700000119999)
      await syncManager.autoDownload()
      expect(fetchMeta).toHaveBeenCalledOnce()
      now.mockReturnValue(1700000120000)
      await syncManager.autoDownload()
      expect(fetchMeta).toHaveBeenCalledTimes(2)
      await syncManager.autoDownload({ forceCheck: true })
      expect(fetchMeta).toHaveBeenCalledTimes(3)
      expect(upload).not.toHaveBeenCalled()
      expect(await getDirtyToken()).toBe(token)
    },
  )

  it("uses one remote read to merge an independent cloud change and upload pending edits", async () => {
    const { targets, base, fetchMeta, upload } = await prepareUpload()
    vi.spyOn(syncProvider, "getSyncTargetsAsync").mockResolvedValue(targets)
    const remote = structuredClone(base)
    remote.spaces[0].title = "Cloud"
    fetchMeta.mockResolvedValue({
      notModified: false,
      updatedAt: "2026-12-15T10:01:00Z",
      etag: '"v2"',
      data: remote,
    })
    await syncManager.autoDownload()
    expect(fetchMeta).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledOnce()
    expect((await dataManager.getUploadData()).spaces[0].title).toBe("Cloud")
    expect(upload.mock.calls[0][0].labels?.[0].title).toBe("First")
    expect(await getDirtyToken()).toBeNull()
  })

  it("uploads at the three-minute deadline even if a recent check returned 304", async () => {
    const { targets, token, fetchMeta, upload } = await prepareUpload()
    vi.spyOn(syncProvider, "getSyncTargetsAsync").mockResolvedValue(targets)
    const now = vi.spyOn(Date, "now").mockReturnValue(token + 179999)
    await syncManager.autoDownload()
    expect(upload).not.toHaveBeenCalled()
    now.mockReturnValue(token + 180000)
    await syncManager.autoDownload()
    expect(fetchMeta).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenCalledOnce()
    expect(await getDirtyToken()).toBeNull()
    await syncManager.autoDownload({ resume: true })
    expect(fetchMeta).toHaveBeenCalledTimes(2)
  })

  it("shares the resume cooldown per target and checks a new target immediately", async () => {
    const { targets, token, fetchMeta, provider } = await prepareUpload()
    vi.spyOn(syncProvider, "getSyncTargetsAsync").mockResolvedValue(targets)
    const now = vi.spyOn(Date, "now").mockReturnValue(token)
    await syncManager.autoDownload()
    now.mockReturnValue(token + 60000)
    await syncManager.autoDownload()
    expect(fetchMeta).toHaveBeenCalledOnce()
    await syncManager.autoDownload({ resume: true, minInterval: 30000 })
    await syncManager.autoDownload({ resume: true, minInterval: 30000 })
    expect(fetchMeta).toHaveBeenCalledTimes(2)
    vi.spyOn(provider, "getTargetKey").mockReturnValue("github:other")
    await syncManager.autoDownload()
    expect(fetchMeta).toHaveBeenCalledTimes(3)
  })

  it("refreshes a changed remote preview and preserves both sides on cancellation", async () => {
    const { targets, base, fetchMeta, upload, token } = await prepareUpload()
    await db.spaces.update(1, { title: "Local" })
    const local = await dataManager.getUploadData()
    const remote = (title: string) => ({
      notModified: false,
      etag: title,
      data: { ...base, spaces: [{ ...base.spaces[0], title }] },
    })
    fetchMeta
      .mockResolvedValueOnce(remote("First"))
      .mockResolvedValueOnce(remote("Second"))
    const decide = vi.fn(async (): Promise<"cancel" | "local"> => "cancel")
    decide.mockResolvedValueOnce("local")
    syncManager.setConflictHandler(decide)
    await expect(
      syncManager.uploadImmediate(false, targets),
    ).rejects.toBeInstanceOf(SyncConflictCancelledError)
    expect(decide).toHaveBeenCalledTimes(2)
    expect(decide).toHaveBeenLastCalledWith(
      expect.objectContaining({ remoteData: remote("Second").data }),
    )
    expect(upload).not.toHaveBeenCalled()
    expect(await dataManager.getUploadData()).toEqual(local)
    expect(await getDirtyToken()).toBe(token)
  })

  it("requires confirmation for existing remote data without a trusted version", async () => {
    const { targets, provider, fetchMeta, upload, token, base } =
      await prepareUpload()
    await provider.clearSyncedRemoteState()
    fetchMeta.mockResolvedValue({ notModified: false, data: base })
    const cancel = vi.fn(async () => "cancel" as const)
    syncManager.setConflictHandler(cancel)
    await expect(
      syncManager.uploadImmediate(false, targets),
    ).rejects.toBeInstanceOf(SyncConflictCancelledError)
    expect(cancel).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledWith(
      expect.objectContaining({
        mergePreview: expect.objectContaining({ mode: "union" }),
      }),
    )
    expect(upload).not.toHaveBeenCalled()
    expect(await getDirtyToken()).toBe(token)
  })

  it("keeps edits made during upload dirty and sends them on the next upload", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1700000000000)
    const { targets, upload, token } = await prepareUpload()
    upload.mockImplementationOnce(async () => {
      await db.labels.update(1, { title: "Second" })
      await syncManager.markDirty()
      return "test"
    })

    await syncManager.uploadImmediate(false, targets)
    expect(upload.mock.calls[0][0]).toMatchObject({
      labels: [{ title: "First" }],
    })
    expect(await getDirtyToken()).toBeGreaterThan(token)
    expect(syncManager.isDirty()).toBe(true)

    await syncManager.uploadImmediate(false, targets)
    expect(upload.mock.calls[1][0]).toMatchObject({
      labels: [{ title: "Second" }],
    })
    expect(await getDirtyToken()).toBeNull()
    expect(syncManager.isDirty()).toBe(false)
  })

  it("keeps the dirty token and the previous snapshot on network failure", async () => {
    const { targets, provider, upload, token, base } = await prepareUpload()
    upload.mockRejectedValueOnce(new Error("offline"))
    await expect(syncManager.uploadImmediate(false, targets)).rejects.toThrow(
      "offline",
    )
    expect(await getDirtyToken()).toBe(token)
    expect(await getSyncBaseSnapshot(provider.getTargetKey(), version)).toEqual(
      base,
    )
  })

  it("reconciles a concurrent remote edit without resending an accepted labels PATCH", async () => {
    const { targets, fetchMeta, upload } = await prepareUpload()
    const remote = await dataManager.getUploadData()
    remote.spaces[0].title = "Edited elsewhere"
    upload.mockRejectedValueOnce(new SyncPartialPatchDivergedError())
    fetchMeta
      .mockResolvedValueOnce({ notModified: true })
      .mockResolvedValueOnce({
        notModified: false,
        updatedAt: "2026-12-15T10:01:00Z",
        etag: '"v2"',
        data: remote,
      })

    await syncManager.uploadImmediate(false, targets)
    expect(upload).toHaveBeenCalledOnce()
    expect(upload.mock.calls[0][0]).toStrictEqual({ labels: remote.labels })
    expect(await dataManager.getUploadData()).toEqual(remote)
    expect(await getDirtyToken()).toBeNull()
  })

  it("rechecks the remote once after PATCH divergence and keeps pending edits if it diverges again", async () => {
    const { targets, fetchMeta, upload, token } = await prepareUpload()
    upload.mockRejectedValue(new SyncPartialPatchDivergedError())
    await expect(
      syncManager.uploadImmediate(false, targets),
    ).resolves.toBeUndefined()
    expect(fetchMeta).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(await getDirtyToken()).toBe(token)
  })
})
