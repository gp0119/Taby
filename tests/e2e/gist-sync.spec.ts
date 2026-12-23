import { expect, test } from "./fixtures.ts"
import { addSpace, collection, confirm, space } from "./actions.ts"
import {
  dirtyToken,
  mockGist,
  openSync,
  syncTitle,
  uploadButton,
  uploadLocal,
} from "./sync.ts"

test("syncs across tabs and preserves changes made while another tab uploads", async ({
  newTabPage: first,
  extensionContext,
}) => {
  const gist = await mockGist(first)
  const second = await extensionContext.newPage()
  await second.goto(first.url())
  await expect(space(second, "My Collections")).toBeVisible()

  await first.bringToFront()
  await addSpace(first, "First")
  await expect(space(second, "First")).toBeVisible()
  await expect.poll(() => dirtyToken(first)).not.toBeNull()
  const original = await dirtyToken(first)

  // 暂停首个 PATCH，确保第二页的修改发生在请求发出后、收到响应前。
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let uploading = false
  await first.route(gist.url, async (route) => {
    if (route.request().method() === "PATCH") {
      uploading = true
      await pending
    }
    await route.fallback()
  })
  try {
    await uploadLocal(first)
    await expect.poll(() => uploading).toBe(true)
    await second.bringToFront()
    await addSpace(second, "Second")
    await expect.poll(() => dirtyToken(second)).toBeGreaterThan(original!)
  } finally {
    release()
  }

  await expect(syncTitle(first)).toBeHidden()
  expect(gist.data.spaces.map((s) => s.title)).toEqual([
    "My Collections",
    "First",
  ])
  expect(await dirtyToken(first)).toBeGreaterThan(original!)
  await expect(space(first, "Second")).toBeVisible()

  await uploadLocal(second)
  await expect(syncTitle(second)).toBeHidden()
  expect(await dirtyToken(second)).toBeNull()
  expect(gist.patches).toHaveLength(2)
  expect(gist.data.spaces.map((s) => s.title)).toEqual([
    "My Collections",
    "First",
    "Second",
  ])
})

test("downloads a remote backup only after confirmation and retains it across reload", async ({
  newTabPage: page,
}) => {
  const gist = await mockGist(page)
  await addSpace(page, "Local")
  await expect.poll(() => dirtyToken(page)).not.toBeNull()
  gist.replace({
    spaces: [{ id: 10, title: "Cloud", order: 1000, icon: "HomeOutline" }],
    collections: [
      { id: 20, title: "Archive", spaceId: 10, order: 1000, labelIds: [40] },
    ],
    labels: [{ id: 40, title: "Docs", color: "#3B82F6" }],
    cards: [
      {
        id: 30,
        title: "Reference",
        url: "https://taby.test/reference",
        description: "Remote note",
        collectionId: 20,
        order: 1000,
      },
    ],
    favicons: [],
  })

  await openSync(page)
  await page
    .getByRole("button", { name: /^(Download Remote|下载远程数据)$/ })
    .click()
  await expect(
    page.getByRole("button", { name: /^(Confirm|确认)$/ }),
  ).toBeVisible()
  await expect(space(page, "Local")).toBeVisible()
  await expect(space(page, "Cloud")).toHaveCount(0)
  await confirm(page)
  await expect(syncTitle(page)).toBeHidden()
  const archive = collection(page, "Archive")
  await expect(archive.locator(".card-title")).toHaveText("Reference")
  await expect(space(page, "Local")).toHaveCount(0)
  expect(await dirtyToken(page)).toBeNull()

  await page.reload()
  await expect(space(page, "Cloud")).toBeVisible()
  await expect(page.locator(".space-item")).toHaveCount(1)
  await expect(archive.getByText("Docs", { exact: true })).toBeVisible()
  await expect(archive.locator(".card-description")).toHaveText("Remote note")
  expect(gist.patches).toHaveLength(0)
})

test("retains pending edits after a network failure and retries the upload", async ({
  newTabPage: page,
}) => {
  const gist = await mockGist(page)
  await addSpace(page, "Pending")
  await expect.poll(() => dirtyToken(page)).not.toBeNull()
  const token = await dirtyToken(page)
  await page.route(gist.url, (route) =>
    route.request().method() === "PATCH"
      ? route.abort("connectionreset")
      : route.fallback(),
  )
  await uploadLocal(page)
  await expect(page.getByText(/Upload Fail|上传失败/i)).toBeVisible()
  expect(gist.patches).toHaveLength(0)
  expect(await dirtyToken(page)).toBe(token)
  await expect(space(page, "Pending")).toBeVisible()

  await page.unroute(gist.url)
  await uploadButton(page).click()
  await expect(syncTitle(page)).toBeHidden()
  expect(gist.patches).toHaveLength(1)
  expect(gist.data.spaces.map((s) => s.title)).toEqual([
    "My Collections",
    "Pending",
  ])
  expect(await dirtyToken(page)).toBeNull()
})
