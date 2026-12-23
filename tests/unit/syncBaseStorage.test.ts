import { describe, expect, it } from "vitest"
import { isSyncBaseVersionMatch } from "@/sync/syncBaseStorage"
import {
  isSyncDataCorruptionError,
  SyncDataValidationError,
  validateSyncData,
} from "@/sync/validateSyncData"

describe("syncBaseStorage version binding", () => {
  const version = { etag: '"e1"', updatedAt: "2026-12-15T10:00:00Z" }

  const etag = { etag: version.etag }
  const timestamp = { updatedAt: version.updatedAt }
  it.each([
    ["matching version", version, { ...version }, true],
    ["weak ETag", { etag: 'W/"e1"' }, etag, true],
    ["no shared field", etag, timestamp, false],
    ["different ETag", version, { ...version, etag: '"e2"' }, false],
    [
      "stale timestamp",
      timestamp,
      { updatedAt: "2026-12-15T10:05:00Z" },
      false,
    ],
    ["missing version", version, undefined, false],
    ["empty version", version, {}, false],
  ] as const)("%s", (_, left, right, matches) => {
    expect(isSyncBaseVersionMatch(left, right)).toBe(matches)
    expect(isSyncBaseVersionMatch(right, left)).toBe(matches)
  })
})

describe("validateSyncData corruption classification", () => {
  it("rejects duplicate IDs before a database import can overwrite records", () => {
    const data = {
      spaces: [
        { id: 1, title: "Work", order: 1000 },
        { id: 1, title: "Home", order: 2000 },
      ],
      collections: [],
      labels: [],
      cards: [],
      favicons: [],
    }
    expect(() => validateSyncData(data)).toThrow(SyncDataValidationError)
  })

  it("classifies SyncDataValidationError as corruption, but not raw HTTP/proxy SyntaxError or network Error", () => {
    let caught: unknown
    try {
      validateSyncData({
        spaces: [{ id: 1, title: "S1", order: 1000 }],
        collections: [],
        labels: [],
        cards: [
          {
            id: 1,
            title: "Orphan",
            url: "https://example.com",
            collectionId: 999,
            order: 1000,
          },
        ],
        favicons: [],
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(SyncDataValidationError)
    expect(isSyncDataCorruptionError(caught)).toBe(true)
    expect(
      isSyncDataCorruptionError(new SyntaxError("Unexpected token '<'")),
    ).toBe(false)
    expect(isSyncDataCorruptionError(new Error("Failed to fetch"))).toBe(false)
  })
})
