import { expect, it, vi } from "vitest"
import { createGistManager } from "@/sync/gistManager"
import { isGzipBase64 } from "@/sync/compression"
import { useMemoryLocalStorage } from "../helpers/memory-storage"

const flags = vi.hoisted(() => ({ gzip: false }))
vi.mock(import("@/utils/constants"), async (original) => ({
  ...(await original()),
  get ENABLE_GIST_GZIP_UPLOAD() {
    return flags.gzip
  },
}))

useMemoryLocalStorage()

it.each([false, true])(
  "round-trips Gist POST and PATCH with gzip=%s",
  async (gzip) => {
    flags.gzip = gzip
    const files: Record<string, { content: string }> = {}
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (init.body) Object.assign(files, JSON.parse(String(init.body)).files)
      return Response.json({ id: "test", files })
    })
    const provider = createGistManager({
      type: "github",
      accessToken: "test",
      gistId: "",
    })
    const data = {
      spaces: [{ id: 1, title: "工作 🌍", order: 1000 }],
      labels: [{ id: 1, title: "Docs", color: "#123456" }],
      collections: [],
      cards: [],
      favicons: [],
    }
    await provider.uploadData(data)
    expect(Object.keys(files).sort()).toEqual(["labels", "spaces"])
    expect(isGzipBase64(files.spaces.content)).toBe(gzip)
    expect((await provider.fetchRemoteMeta()).data).toEqual(data)

    // 切换格式后，增量更新会让同一个 Gist 同时包含两种格式。
    flags.gzip = !gzip
    await provider.uploadData({ labels: [] })
    expect(isGzipBase64(files.labels.content)).toBe(!gzip)
    expect(isGzipBase64(files.spaces.content)).toBe(gzip)
    expect((await provider.fetchRemoteMeta()).data).toEqual({
      ...data,
      labels: [],
    })
  },
)
