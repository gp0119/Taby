import { expect, test } from "./fixtures.ts"
import {
  addSpace,
  addCollection,
  collection,
  confirm,
  space,
} from "./actions.ts"

test("persists a new space and collections through the card lifecycle", async ({
  newTabPage: page,
  extensionContext,
}) => {
  await addSpace(page, "E2E Space")
  const workspace = space(page, "E2E Space")
  await workspace.click()
  await addCollection(page, "Inbox")
  await addCollection(page, "Reading")
  const inbox = collection(page, "Inbox")
  const reading = collection(page, "Reading")
  await page.reload()
  await workspace.click()
  await expect(inbox).toBeVisible()
  await expect(reading).toBeVisible()

  const url = "https://taby.test/article"
  await extensionContext.route("https://taby.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Example article</title>",
    }),
  )
  const article = await extensionContext.newPage()
  await article.goto(url)
  await page.bringToFront()
  const tab = page
    .locator(".right-aside-item")
    .filter({ hasText: "Example article" })
  await tab.dragTo(inbox.locator(".card-wrapper"), { steps: 24 })
  await expect(inbox.locator(".card-title")).toHaveText("Example article")
  await article.close()

  const card = inbox.locator(".card-item")
  await card.hover()
  await card.locator(".more-button").click()
  await expect(
    page.locator(".n-modal").getByPlaceholder(/Url|链接|网址/i),
  ).toHaveValue(url)
  await page
    .locator(".n-modal")
    .getByPlaceholder(/Title|标题/i)
    .fill("Read later")
  await page.locator("textarea.detail-input").fill("Chapter 2")
  await page.getByRole("button", { name: /^(Save|保存)$/ }).click()
  await expect(card.locator(".card-title")).toHaveText("Read later")
  await expect(card.locator(".card-description")).toHaveText("Chapter 2")

  await card.dragTo(reading.locator(".card-wrapper"), { steps: 24 })
  await expect(reading.locator(".card-title")).toHaveText("Read later")
  await expect(card).toHaveCount(0)
  await page.reload()
  await workspace.click()
  await expect(reading.locator(".card-description")).toHaveText("Chapter 2")
  await expect(inbox.locator(".card-item")).toHaveCount(0)

  const moved = reading.locator(".card-item")
  await moved.hover()
  await moved.locator(".more-button").click()
  await expect(
    page.locator(".n-modal").getByPlaceholder(/Url|链接|网址/i),
  ).toHaveValue(url)
  await page.getByRole("button", { name: /^(Delete Card|删除Card)$/i }).click()
  await confirm(page)
  await expect(moved).toHaveCount(0)
  await page.reload()
  await workspace.click()
  await expect(reading.locator(".empty-text")).toBeVisible()
  await expect(page.locator("main .card-item")).toHaveCount(0)
})
