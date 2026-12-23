import type { Page } from "@playwright/test"
import { expect } from "./fixtures.ts"

export const space = (page: Page, title: string) =>
  page.locator(".space-item").getByText(title, { exact: true })

export const collection = (page: Page, title: string) =>
  page.locator("main [data-collection-id]").filter({
    visible: true,
    has: page.getByText(title, { exact: true }),
  })

export async function addSpace(page: Page, title: string) {
  await page
    .getByRole("button", { name: /add\s*space|新建空间|添加空间/i })
    .click()
  const input = page.locator("aside input").first()
  await input.fill(title)
  await input.press("Enter")
  await expect(space(page, title)).toBeVisible()
}

export async function renameSpace(page: Page, title: string) {
  await page.locator(".nav-space-title").click()
  const input = page.locator(".nav-space-meta input")
  await input.fill(title)
  await input.press("Enter")
  await expect(space(page, title)).toBeVisible()
}

export async function addCollection(page: Page, title: string) {
  await page
    .getByRole("button", { name: /add\s*collection|新建分组|添加分组/i })
    .click()
  const input = page.locator("main input, section input").first()
  await input.fill(title)
  await input.press("Enter")
  await expect(collection(page, title).locator(".card-wrapper")).toBeVisible()
}

export async function confirm(page: Page) {
  await page.getByRole("button", { name: /^(Confirm|确认)$/ }).click()
}
