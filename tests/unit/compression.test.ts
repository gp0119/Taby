import { describe, expect, it } from "vitest"
import {
  compressGzipBase64,
  compressGzipBytes,
  decodeSyncContent,
  decompressGzipBase64,
  isGzipBytes,
} from "@/sync/compression"

describe("compression", () => {
  it("round-trips gzip-base64 with CJK, emoji, and large JSON payloads", async () => {
    const payload = JSON.stringify(
      Array.from({ length: 500 }, (_, i) => ({
        id: i + 1,
        title: `常用开发文档 📚 #${i + 1}`,
        url: `https://example.com/docs/${i + 1}`,
      })),
    )

    const encoded = await compressGzipBase64(payload)
    expect(encoded.length).toBeLessThan(payload.length)
    expect(await decompressGzipBase64(encoded)).toBe(payload)
  })

  it("reads existing gz: backups from text and UTF-8 bytes", async () => {
    // 固定备份样本，避免编码器和解码器同时变更导致兼容性回归被掩盖。
    const backup = "gz:H4sIAAAAAAAAE6tWykjNyclXslJ6smPa86k9SrUA8h8tWRIAAAA="
    const text = '{"hello":"世界"}'
    expect(await decodeSyncContent(backup)).toBe(text)
    expect(await decodeSyncContent(new TextEncoder().encode(backup))).toBe(text)
  })

  it("distinguishes raw gzip from plain JSON in byte arrays and buffers", async () => {
    const text = '{"hello":"世界"}'
    const plain = new TextEncoder().encode(text)
    const gzip = await compressGzipBytes(text)
    expect(isGzipBytes(plain)).toBe(false)
    expect(isGzipBytes(gzip)).toBe(true)
    for (const input of [text, plain, plain.buffer, gzip, gzip.buffer]) {
      expect(await decodeSyncContent(input)).toBe(text)
    }
  })
})
