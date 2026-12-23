import type { Page, Worker } from "@playwright/test"
import type { SyncData } from "@/type"
import { expect, test } from "./fixtures.ts"
import { confirm, renameSpace, space } from "./actions.ts"
import { mockGist, dirtyToken, syncTitle, uploadLocal } from "./sync.ts"

const webdavPath = "/taby-e2e/sync.json"

async function configureWebdav(page: Page, port: number) {
  await page.evaluate(async (port) => {
    const config: Record<string, string> = {
      syncConfigVersion: "2",
      syncType: "webdav",
      webdavProtocol: "http",
      webdavHost: "127.0.0.1",
      webdavPort: String(port),
      webdavFolder: "taby-e2e",
      webdavFilename: "sync.json",
      webdavUsername: "tester",
      webdavPassword: "secret",
    }
    Object.entries(config).forEach(([k, v]) => localStorage.setItem(k, v))
    await chrome.storage.sync.set(config)
    await chrome.storage.local.set({ ...config, syncIntervalMinutes: 1 })
  }, port)
}

async function triggerBackgroundSync(worker: Worker) {
  const alarm = "taby-background-sync"
  const token = Date.now() - 10 * 60 * 1000
  await worker.evaluate(
    async ({ alarm, token }) => {
      await chrome.alarms.clear(alarm)
      await chrome.storage.local.set({ syncDirty: token })
    },
    { alarm, token },
  )
  // 等待扩展响应 dirty 变更完成排期，再提前触发同一个 alarm。
  await expect
    .poll(() =>
      worker.evaluate(async (name) => !!(await chrome.alarms.get(name)), alarm),
    )
    .toBe(true)
  await worker.evaluate(async (name) => {
    await chrome.alarms.create(name, { when: Date.now() + 50 })
  }, alarm)
  return token
}

test.describe("Taby MV3 extension sync E2E", () => {
  test("MV3 Service Worker executes real WebDAV background upload without DOM/window errors", async ({
    newTabPage,
    serviceWorker,
    mockWebdav,
  }) => {
    await configureWebdav(newTabPage, mockWebdav.port)
    await triggerBackgroundSync(serviceWorker)

    await expect
      .poll(() => mockWebdav.getPutCount(webdavPath), {
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(1)

    const uploaded = mockWebdav.getFile(webdavPath)
    expect(uploaded).toBeDefined()
    const payload = JSON.parse(uploaded!.content.toString("utf8")) as {
      data: SyncData
    }
    expect(payload.data.spaces.length).toBeGreaterThanOrEqual(1)
    expect(payload.data.spaces[0].title).toBe("My Collections")

    await expect.poll(() => dirtyToken(newTabPage)).toBeNull()
  })

  test("defers a WebDAV conflict in the background until the user syncs manually", async ({
    newTabPage: page,
    serviceWorker,
    mockWebdav,
  }) => {
    await configureWebdav(page, mockWebdav.port)
    await uploadLocal(page)
    await expect(syncTitle(page)).toBeHidden()
    expect(mockWebdav.getPutCount(webdavPath)).toBe(1)

    await renameSpace(page, "Local")
    await expect.poll(() => dirtyToken(page)).not.toBeNull()
    const payload = JSON.parse(
      mockWebdav.getFile(webdavPath)!.content.toString(),
    ) as { data: SyncData }
    payload.data.spaces[0].title = "Remote"
    const remote = JSON.stringify(payload)
    mockWebdav.seedFile(webdavPath, remote)

    const reads = mockWebdav.getReadCount(webdavPath)
    const token = await triggerBackgroundSync(serviceWorker)
    await expect
      .poll(() => mockWebdav.getReadCount(webdavPath))
      .toBeGreaterThan(reads)
    // 确认后台已读远端并释放上传锁，避免在冲突处理结束前断言未写入。
    await page.evaluate(() =>
      navigator.locks.request("taby-sync-upload", () => {}),
    )
    expect(mockWebdav.getPutCount(webdavPath)).toBe(1)
    expect(mockWebdav.getFile(webdavPath)?.content.toString()).toBe(remote)
    expect(await dirtyToken(page)).toBe(token)
    await expect(space(page, "Local")).toBeVisible()
    const conflict = page.getByText("检测到同步冲突")
    await expect(conflict).toHaveCount(0)

    await uploadLocal(page)
    await expect(conflict).toBeVisible()
    await expect(
      page.getByRole("button", { name: "合并", exact: true }),
    ).toBeVisible()
  })

  test("requires secondary confirmation before overwriting corrupted remote Gist on manual upload", async ({
    newTabPage: page,
  }) => {
    const gist = await mockGist(page)
    gist.corrupt()
    await uploadLocal(page)
    await expect(
      page.getByText(/远端数据格式异常或并非有效的 Taby 备份/),
    ).toBeVisible()
    expect(gist.patches).toHaveLength(0)
    await confirm(page)
    await expect(syncTitle(page)).toBeHidden()
    expect(gist.patches).toHaveLength(1)
    expect(gist.patches[0]).toMatchObject({
      spaces: [{ title: "My Collections" }],
      collections: [],
      cards: [],
      labels: [],
      favicons: [],
    })
  })
})
