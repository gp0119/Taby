import { assert, describe, expect, it } from "vitest"
import { useMemoryLocalStorage } from "../helpers/memory-storage"
import { AuthType, createClient } from "webdav"
import type { SyncData } from "@/type"
import { createGistManager } from "@/sync/gistManager"
import { createWebdavManager } from "@/sync/webdavManager"
import {
  buildWebdavLocation,
  testWebdavConnection,
  type WebdavConfig,
  type WebdavCredential,
} from "@/sync/webdavConfig"
import {
  getChangedSyncTables,
  SyncPartialPatchDivergedError,
} from "@/sync/syncDiff"
import { GITHUB_API, GITEE_API } from "@/utils/constants"

const createSampleSyncData = (marker: string): SyncData => ({
  spaces: [
    {
      id: 1,
      title: `Taby Live Test ${marker}`,
      order: 1000,
      icon: "StorefrontOutline",
    },
  ],
  collections: [
    {
      id: 10,
      title: "Live Docs",
      spaceId: 1,
      order: 1000,
      labelIds: [1],
    },
  ],
  labels: [{ id: 1, title: "LiveTag", color: "#3B82F6" }],
  cards: [
    {
      id: 100,
      title: "Taby Live Card",
      url: "https://example.com/taby-live-test",
      description: `marker:${marker}`,
      collectionId: 10,
      order: 1000,
      faviconId: 1,
    },
  ],
  favicons: [{ id: 1, url: "https://example.com/favicon.ico" }],
})

async function deleteRemoteGist(
  type: "github" | "gitee",
  token: string,
  gistId: string,
) {
  const api = type === "gitee" ? GITEE_API : GITHUB_API
  const headers: Record<string, string> =
    type === "gitee"
      ? {
          Accept: "application/json",
          Authorization: `token ${token}`,
        }
      : {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        }
  const res = await fetch(`${api}/gists/${gistId}`, {
    method: "DELETE",
    headers,
  })
  if (!res.ok && res.status !== 404) {
    throw new Error(
      `Failed to delete temporary ${type} gist ${gistId}: ${res.status} ${await res.text()}`,
    )
  }
}

async function runGistLiveSuite(type: "github" | "gitee", token: string) {
  const marker = String(Date.now())
  const initialData = createSampleSyncData(marker)
  let createdGistId = ""

  try {
    // 1. 创建临时私有 Gist（不触碰用户主力 Gist）
    const deviceA = createGistManager({
      type,
      accessToken: token,
      gistId: "",
    })
    createdGistId = await deviceA.uploadData(initialData)
    expect(createdGistId, `${type}: should return created gistId`).toBeTruthy()

    const initialUpdatedAt = await deviceA.getLastRemoteUpdatedAt()
    expect(
      initialUpdatedAt,
      `${type}: should persist updatedAt after create`,
    ).toBeTruthy()

    // 2. 强制读取并校验往返数据一致性，同时稳定 GET 侧的 ETag（GitHub POST 后 1 秒内 ETag/updated_at 可能微调）
    const readBack = await deviceA.fetchRemoteMeta({ forceRead: true })
    expect(readBack.notModified).toBe(false)
    expect(readBack.data).toStrictEqual(initialData)
    await deviceA.commitSyncedRemoteState(readBack.updatedAt, readBack.etag)

    // 3. 条件 GET（GitHub 支持 304；若服务端返回了 ETag 则验证 304）
    if (await deviceA.getLastEtag()) {
      const cachedMeta = await deviceA.fetchRemoteMeta()
      expect(
        cachedMeta.notModified,
        `${type}: conditional GET with matching ETag should return 304 notModified`,
      ).toBe(true)
    }

    // 4. 正常局部 PATCH（仅修改 labels）+ 响应未上传表校验
    const withNewLabel = structuredClone(initialData)
    withNewLabel.labels.push({ id: 2, title: "SecondTag", color: "#22C55E" })
    const labelDiff = getChangedSyncTables(withNewLabel, initialData)
    expect(Object.keys(labelDiff)).toStrictEqual(["labels"])

    await deviceA.uploadData(labelDiff, { expectedFullData: withNewLabel })
    const afterLabelPatch = await deviceA.fetchRemoteMeta({ forceRead: true })
    expect(afterLabelPatch.data).toStrictEqual(withNewLabel)

    const etagBeforeRace = await deviceA.getLastEtag()
    const updatedAtBeforeRace = await deviceA.getLastRemoteUpdatedAt()

    // 5. 并发局部 PATCH 分歧检测：模拟设备 B 修改了 spaces，设备 A 在未知情下仅 PATCH labels
    const deviceB = createGistManager(
      {
        type,
        accessToken: token,
        gistId: createdGistId,
      },
      undefined,
      true,
    )
    const deviceBData = structuredClone(withNewLabel)
    deviceBData.spaces[0].title = `Edited By Device B ${marker}`
    const bDiff = getChangedSyncTables(deviceBData, withNewLabel)
    await deviceB.uploadData(bDiff, { expectedFullData: deviceBData })

    // 恢复 A 的本地版本认知（因为同一进程共享内存 localStorage，deviceB 写入覆盖了相同 stateKey）
    await deviceA.commitSyncedRemoteState(updatedAtBeforeRace, etagBeforeRace)

    const deviceALabelEdit = structuredClone(withNewLabel)
    deviceALabelEdit.labels.push({
      id: 3,
      title: "ConcurrentTag",
      color: "#EF4444",
    })
    const aDiff = getChangedSyncTables(deviceALabelEdit, withNewLabel)

    await expect(
      deviceA.uploadData(aDiff, {
        expectedFullData: deviceALabelEdit,
      }),
      `${type}: partial PATCH should detect concurrent edits in omitted tables`,
    ).rejects.toBeInstanceOf(SyncPartialPatchDivergedError)

    // 分歧时不应覆盖设备 A 之前的 ETag，确保后续能拉取 B 的修改
    expect(await deviceA.getLastEtag()).toBe(etagBeforeRace)
  } finally {
    if (createdGistId) {
      await deleteRemoteGist(type, token, createdGistId)
    }
  }
}

describe("live sync providers (real remote integration)", () => {
  useMemoryLocalStorage()

  it.for(["github", "gitee"] as const)(
    "%s Gist: create, read, conditional GET, partial PATCH and divergence detection",
    async (type, t) => {
      const key = `TABY_TEST_${type.toUpperCase()}_TOKEN`
      const token = process.env[key]?.trim()
      if (!token) return t.skip(`${key} is not set in .env`)
      await runGistLiveSuite(type, token)
    },
  )

  it("WebDAV: test connection, upload temp file, ETag/lastmod cache hit, forceRead, update, cleanup", async (t) => {
    const host = process.env.TABY_TEST_WEBDAV_HOST?.trim()
    if (!host) return t.skip("TABY_TEST_WEBDAV_HOST is not set in .env")

    const marker = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const config: WebdavConfig = {
      protocol:
        process.env.TABY_TEST_WEBDAV_PROTOCOL?.trim() === "http"
          ? "http"
          : "https",
      host,
      port: process.env.TABY_TEST_WEBDAV_PORT?.trim() || "",
      folder: process.env.TABY_TEST_WEBDAV_FOLDER?.trim() || "",
      filename: `.taby-live-test-${marker}.json`,
    }
    const credential: WebdavCredential = {
      username: process.env.TABY_TEST_WEBDAV_USERNAME?.trim() || "",
      password: process.env.TABY_TEST_WEBDAV_PASSWORD?.trim() || "",
    }
    const location = buildWebdavLocation(config)
    assert.isDefined(location, "WebDAV location should be valid")

    const manager = createWebdavManager(config, credential)
    const initialData = createSampleSyncData(marker)

    try {
      // 1. 连通性测试
      await testWebdavConnection(config, credential)

      // 2. 上传临时测试文件
      const url = await manager.uploadData(initialData)
      expect(url).toBe(location.url)
      expect(
        await manager.getLastRemoteUpdatedAt(),
        "WebDAV should persist lastRemoteUpdatedAt after upload",
      ).toBeTruthy()

      // 3. 条件检查应命中未变更
      const cached = await manager.fetchRemoteMeta()
      expect(
        cached.notModified,
        "WebDAV fetchRemoteMeta should return notModified when unchanged",
      ).toBe(true)

      // 4. 强制读取并校验数据往返一致
      const readBack = await manager.fetchRemoteMeta({ forceRead: true })
      expect(readBack.notModified).toBe(false)
      expect(readBack.data).toStrictEqual(initialData)

      // 5. 二次更新并验证读取结果
      const updatedData = structuredClone(initialData)
      updatedData.spaces[0].title = `Updated WebDAV ${marker}`
      await manager.uploadData(updatedData)
      const readUpdated = await manager.fetchRemoteMeta({ forceRead: true })
      expect(readUpdated.data).toStrictEqual(updatedData)
    } finally {
      const hasCredentials = !!(credential.username || credential.password)
      const client = createClient(location.baseUrl, {
        authType: hasCredentials ? AuthType.Auto : AuthType.None,
        username: credential.username,
        password: credential.password,
      })
      try {
        await client.deleteFile(location.filePath)
      } catch {
        /* ignore cleanup errors if file was never created */
      }
    }
  })
})
