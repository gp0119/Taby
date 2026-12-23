import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { addSpace, renameSpace, space } from "./actions.ts"
import {
  dirtyToken,
  mockGist,
  openSync,
  syncTitle,
  uploadButton,
  uploadLocal,
} from "./sync.ts"

const conflictTitle = "检测到同步冲突"

async function establishBase(page: Page, id?: string) {
  const gist = await mockGist(page, id)
  await uploadLocal(page)
  await expect(syncTitle(page)).toBeHidden()
  expect(gist.patches).toHaveLength(1)
  return gist
}

async function openConflict(page: Page) {
  const gist = await establishBase(page)
  await renameSpace(page, "Local")
  await expect.poll(() => dirtyToken(page)).not.toBeNull()
  const pending = await dirtyToken(page)
  gist.replace({
    ...gist.data,
    spaces: [
      { ...gist.data.spaces[0], title: "Remote" },
      { id: 2, title: "Extra", order: 2000, icon: "HomeOutline" },
    ],
  })
  await uploadLocal(page)
  await expect(page.getByText(conflictTitle)).toBeVisible()
  await expect(
    page.getByRole("button", { name: "合并", exact: true }),
  ).toBeVisible()
  expect(gist.patches).toHaveLength(1)
  return { gist, pending }
}

test("summarizes both versions and preserves both sides on close", async ({
  newTabPage: page,
}) => {
  const { gist, pending } = await openConflict(page)
  const dialog = page.locator(".sync-conflict")
  await expect(dialog.getByRole("columnheader")).toHaveText([
    "数据",
    "本地",
    "云端",
  ])
  await expect(
    dialog.getByRole("row", { name: /Space/ }).getByRole("cell"),
  ).toHaveText(["1", "2"])
  await expect(dialog.getByRole("rowheader")).toHaveText([
    "Space",
    "Collection",
    "Card",
    "修改时间",
  ])
  await expect(dialog).not.toContainText(/变更明细|合并后|查看更多|处冲突/)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 580 })
    const actions = dialog.locator(".sync-actions button")
    await expect(actions).toHaveCount(3)
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      .toBe(true)
    for (const button of await actions.all())
      await expect(button).toBeInViewport({ ratio: 1 })
  }
  await dialog.locator(".n-dialog__close").click()
  await expect(page.getByText("已取消上传")).toBeVisible()
  await expect(page.getByText(conflictTitle)).toBeHidden()
  await expect(page.locator(".space-item")).toHaveText(["Local"])
  expect(await dirtyToken(page)).toBe(pending)
  expect(gist.patches).toHaveLength(1)
  expect(gist.data.spaces.map((s) => s.title)).toEqual(["Remote", "Extra"])
})

for (const { choice, titles, writes } of [
  { choice: "合并", titles: ["Local", "Extra"], writes: 1 },
  { choice: "云端覆盖本地", titles: ["Remote", "Extra"], writes: 0 },
  { choice: "本地覆盖云端", titles: ["Local"], writes: 1 },
]) {
  test(`resolves a conflicting rename via “${choice}”`, async ({
    newTabPage: page,
  }) => {
    const { gist } = await openConflict(page)
    await page.getByRole("button", { name: choice, exact: true }).click()
    await expect(syncTitle(page)).toBeHidden()
    expect(gist.patches).toHaveLength(1 + writes)
    expect(gist.data.spaces.map((s) => s.title)).toEqual(titles)
    expect(await dirtyToken(page)).toBeNull()
    await expect(page.locator(".space-item")).toHaveText(titles)
    await page.reload()
    await expect(page.locator(".space-item")).toHaveText(titles)
  })
}

test("automatically merges a local addition with an independent remote rename", async ({
  newTabPage: page,
}) => {
  const gist = await establishBase(page)
  await addSpace(page, "Local")
  await expect.poll(() => dirtyToken(page)).not.toBeNull()
  gist.replace({
    ...gist.data,
    spaces: [{ ...gist.data.spaces[0], title: "Remote" }],
  })
  await uploadLocal(page)
  await expect(page.getByText(/已自动合并云端与本地更改/)).toBeVisible()
  await expect(syncTitle(page)).toBeHidden()
  await expect(page.getByText(conflictTitle)).toHaveCount(0)
  await expect(page.locator(".space-item")).toHaveText(["Remote", "Local"])
  expect(gist.patches).toHaveLength(2)
  expect(gist.data.spaces.map((s) => s.title)).toEqual(["Remote", "Local"])
  expect(await dirtyToken(page)).toBeNull()
})

test("switching back to a Gist with a matching ETag requires confirmation before merging", async ({
  newTabPage: page,
}) => {
  // 两个目标各有自己的快照，ETag 和时间戳相同，内容不同。
  const previous = await establishBase(page, "previous-gist")
  const active = await mockGist(page, "active-gist")
  await renameSpace(page, "Active")
  await uploadLocal(page)
  await expect(syncTitle(page)).toBeHidden()
  expect(active.patches).toHaveLength(1)
  await openSync(page)
  const gistId = page.getByPlaceholder(/GistId/i)
  await expect(gistId).toHaveValue(active.id)
  await gistId.fill(previous.id)
  const read = page.waitForRequest(
    (request) => request.url() === previous.url && request.method() === "GET",
  )
  await uploadButton(page).click()
  expect((await read).headers()["if-none-match"]).toBeUndefined()
  await expect(page.getByText(conflictTitle)).toBeVisible()
  await expect(page.getByText(/缺少上次同步基准/)).toBeVisible()
  expect(previous.patches).toHaveLength(1)
  expect(await page.evaluate(() => localStorage.getItem("githubGistId"))).toBe(
    active.id,
  )

  await page.getByRole("button", { name: "合并两边数据" }).click()
  await expect(syncTitle(page)).toBeHidden()
  expect(previous.patches).toHaveLength(2)
  expect(previous.data.spaces.map((s) => s.title)).toEqual([
    "My Collections",
    "Active",
  ])
  expect(active.patches).toHaveLength(1)
  expect(active.data.spaces.map((s) => s.title)).toEqual(["Active"])
  await expect(space(page, "My Collections")).toBeVisible()
  await expect(space(page, "Active")).toBeVisible()
  await page.reload()
  await openSync(page)
  await expect(gistId).toHaveValue(previous.id)
})
