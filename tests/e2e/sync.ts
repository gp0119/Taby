import { gunzipSync } from "node:zlib"
import type { Page } from "@playwright/test"
import LZString from "lz-string"
import type { SyncData } from "@/type"
import { expect } from "./fixtures.ts"
import { space } from "./actions.ts"

export const syncTitle = (page: Page) =>
  page.getByText(/^(Sync Settings|同步设置)$/)

export const uploadButton = (page: Page) =>
  page.getByRole("button", { name: /^(Upload Local|上传本地数据)$/ })

export async function openSync(page: Page) {
  await page.getByRole("button", { name: /^(Sync|同步)$/ }).click()
  await expect(syncTitle(page)).toBeVisible()
}

export async function uploadLocal(page: Page) {
  await openSync(page)
  await uploadButton(page).click()
}

export async function dirtyToken(page: Page): Promise<number | null> {
  return page.evaluate(async () => {
    const { syncDirty } = await chrome.storage.local.get("syncDirty")
    if (syncDirty === undefined) return null
    if (typeof syncDirty !== "number")
      throw new Error("Invalid syncDirty token")
    return syncDirty
  })
}

function decodeFile(content: string) {
  const json = content.startsWith("gz:")
    ? gunzipSync(Buffer.from(content.slice(3), "base64")).toString()
    : LZString.decompressFromUTF16(content)
  return JSON.parse(json)
}

// 每个测试都有独立的扩展配置和 Gist，GET 和 PATCH 共享版本及文件内容。
export async function mockGist(page: Page, id = "taby-e2e") {
  const url = `https://api.github.com/gists/${id}`
  let version = 1
  const etag = () => `"v${version}"`
  const updatedAt = () =>
    new Date(Date.UTC(2026, 0, 1, 0, version)).toISOString()
  let data: SyncData = {
    spaces: [
      {
        id: 1,
        title: "My Collections",
        order: 1000,
        icon: "StorefrontOutline",
      },
    ],
    collections: [],
    cards: [],
    labels: [],
    favicons: [],
  }
  const patches: Partial<SyncData>[] = []
  let corrupted = false
  function replace(next: SyncData) {
    corrupted = false
    data = next
    version++
  }

  await page.context().route(url, async (route) => {
    const request = route.request()
    if (request.method() === "GET") {
      if (request.headers()["if-none-match"] === etag()) {
        return route.fulfill({ status: 304, headers: { ETag: etag() } })
      }
    } else if (request.method() === "PATCH") {
      const files: Record<string, { content: string }> =
        request.postDataJSON().files
      const patch = Object.fromEntries(
        Object.entries(files).map(([key, file]) => [
          key,
          decodeFile(file.content),
        ]),
      )
      patches.push(patch)
      replace({ ...data, ...patch })
    } else {
      return route.abort()
    }
    const files = Object.fromEntries(
      Object.entries(data).map(([key, rows]) => [
        key,
        {
          content: LZString.compressToUTF16(JSON.stringify(rows)),
          truncated: false,
        },
      ]),
    )
    if (corrupted) delete files.spaces
    await route.fulfill({
      headers: { ETag: etag() },
      json: { id, updated_at: updatedAt(), files },
    })
  })

  await page.evaluate(
    async ({ id, etag, updatedAt }) => {
      const config = {
        syncConfigVersion: "2",
        syncType: "github",
        githubGistId: id,
        githubAccessToken: "mock-token",
      }
      const state = {
        ...config,
        "syncLastRemoteUpdatedAt:github": updatedAt,
        "syncLastEtag:github": etag,
      }
      Object.entries(state).forEach(([k, v]) => localStorage.setItem(k, v))
      await chrome.storage.sync.set(config)
      await chrome.storage.local.set(state)
    },
    { id, etag: etag(), updatedAt: updatedAt() },
  )
  await page.reload()
  await expect(space(page, "My Collections")).toBeVisible()
  return {
    id,
    url,
    patches,
    replace,
    corrupt() {
      corrupted = true
      version++
    },
    get data() {
      return data
    },
  }
}
