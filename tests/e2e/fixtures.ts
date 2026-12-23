import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test"
import { MockWebdavServer } from "../helpers/mock-sync-server.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.resolve(__dirname, "../../dist")

export interface ExtensionFixtures {
  extensionContext: BrowserContext
  extensionId: string
  serviceWorker: Worker
  newTabPage: Page
  mockWebdav: MockWebdavServer
}

export const test = base.extend<ExtensionFixtures>({
  mockWebdav: async ({}, use) => {
    const server = new MockWebdavServer()
    await server.start()
    await use(server)
    await server.stop()
  },

  extensionContext: async ({}, use) => {
    if (!fs.existsSync(path.join(DIST_DIR, "manifest.json"))) {
      throw new Error(
        `Built extension not found at ${DIST_DIR}. Run "pnpm build:extension" first.`,
      )
    }
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "taby-e2e-"))
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      args: [
        `--disable-extensions-except=${DIST_DIR}`,
        `--load-extension=${DIST_DIR}`,
      ],
    })
    const pageErrors: string[] = []
    context.on("weberror", (event) => pageErrors.push(event.error().message))
    try {
      await use(context)
      expect(pageErrors, "Uncaught page errors").toEqual([])
    } finally {
      await context.close()
      fs.rmSync(userDataDir, { recursive: true, force: true })
    }
  },

  serviceWorker: async ({ extensionContext }, use) => {
    let worker = extensionContext.serviceWorkers()[0]
    if (!worker) {
      worker = await extensionContext.waitForEvent("serviceworker")
    }
    const swErrors: string[] = []
    worker.on("console", (msg) => {
      if (msg.type() === "error") {
        swErrors.push(msg.text())
      }
    })
    await use(worker)
    expect(swErrors, "Service worker errors").toEqual([])
  },

  extensionId: async ({ serviceWorker }, use) => {
    const match = serviceWorker.url().match(/^chrome-extension:\/\/([^/]+)/)
    if (!match) {
      throw new Error(`Unexpected service worker URL: ${serviceWorker.url()}`)
    }
    await use(match[1])
  },

  newTabPage: async ({ extensionContext, extensionId }, use) => {
    const page = await extensionContext.newPage()
    await page.goto(`chrome-extension://${extensionId}/newtab.html`)
    await expect(page.getByText("My Collections").first()).toBeVisible()
    await use(page)
  },
})

export { expect }
