import { readFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { collection, confirm, space } from "./actions.ts"

async function importBackup(page: Page, buffer: Buffer) {
  await page.getByRole("button", { name: /^(Import|导入)$/ }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer,
  })
  await expect(page.getByText("backup.json", { exact: true })).toBeVisible()
  await confirm(page)
  await expect(space(page, "Library")).toBeVisible()
  await space(page, "Library").click()
  await expect(collection(page, "Docs")).toBeVisible()
}

async function exportBackup(page: Page) {
  await page.getByRole("button", { name: /^(Export|导出)$/ }).click()
  const downloading = page.waitForEvent("download")
  await confirm(page)
  const file = await downloading
  return readFile(await file.path())
}

test("exports and restores a deleted space with its collections, tags and cards", async ({
  newTabPage: page,
}) => {
  const sample = [
    {
      title: "Library",
      icon: "HomeOutline",
      collections: [
        {
          title: "Docs",
          labels: [{ title: "Tech" }],
          cards: [
            {
              title: "Guide",
              url: "https://taby.test/guide",
              description: "中文笔记",
              favicon: "",
            },
          ],
        },
        {
          title: "News",
          labels: [],
          cards: [
            {
              title: "Weekly",
              url: "https://taby.test/news",
              description: "Issue 1",
              favicon: "",
            },
          ],
        },
      ],
    },
  ]
  await importBackup(page, Buffer.from(JSON.stringify(sample)))
  const backup = await exportBackup(page)
  const exported = JSON.parse(backup.toString())
  expect(exported).toMatchObject(sample)

  await page.locator(".nav-space-title").click()
  await page
    .getByRole("button", { name: /^(Delete Space|删除Space)$/i })
    .click()
  await confirm(page)
  await expect(space(page, "Library")).toHaveCount(0)
  await expect(collection(page, "Docs")).toHaveCount(0)

  await importBackup(page, backup)
  await page.reload()
  await expect(collection(page, "Docs").locator(".card-title")).toHaveText(
    "Guide",
  )
  await expect(
    collection(page, "Docs").getByText("Tech", { exact: true }),
  ).toBeVisible()
  await expect(collection(page, "News").locator(".card-title")).toHaveText(
    "Weekly",
  )
  expect(JSON.parse((await exportBackup(page)).toString())).toEqual(exported)
})
