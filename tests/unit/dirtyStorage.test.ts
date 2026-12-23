import "fake-indexeddb/auto"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { useMemoryLocalStorage } from "../helpers/memory-storage"

// 模拟不同页面：独立加载模块并建立各自的 Dexie 连接，共享存储和锁。
async function openPage() {
  vi.resetModules()
  const storage = await import("@/sync/dirtyStorage")
  const { db } = await import("@/db/database")
  onTestFinished(() => db.close())
  return storage
}

// 旧版 Node 没有 Web Locks 时，按锁名串行执行同一队列中的操作。
function createLockQueue() {
  const queues = new Map<string, Promise<unknown>>()
  return {
    request(name: string, action: () => Promise<unknown>) {
      const previous = queues.get(name) ?? Promise.resolve()
      const next = previous.then(action, action)
      queues.set(name, next)
      return next
    },
  }
}

describe("dirtyStorage", () => {
  useMemoryLocalStorage()

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(["Web Locks", "IndexedDB"])(
    "serializes concurrent edits and stale upload cleanup across pages with %s",
    async (backend) => {
      const locks =
        backend === "Web Locks"
          ? (globalThis.navigator?.locks ?? createLockQueue())
          : undefined
      vi.stubGlobal("navigator", { locks })
      const request = locks && vi.spyOn(locks, "request")
      const a = await openPage()
      const b = await openPage()
      const now = 1700000000000
      vi.spyOn(Date, "now").mockReturnValue(now)

      expect(await a.getDirtyToken()).toBeNull()
      const tokens = await Promise.all([a.markDirtyAsync(), b.markDirtyAsync()])
      expect(tokens.sort((x, y) => x - y)).toEqual([now, now + 1])
      const uploaded = await a.getDirtyToken()
      expect(uploaded).toBe(now + 1)

      // B 正在写入下一次修改，A 同时尝试清除上一次上传的标记。
      const [latest] = await Promise.all([
        b.markDirtyAsync(),
        a.clearDirtyIfUnchanged(uploaded),
      ])
      expect(latest).toBe(now + 2)
      expect(await a.getDirtyToken()).toBe(latest)
      await a.clearDirtyIfUnchanged(latest)
      expect(await b.getDirtyToken()).toBeNull()
      if (request) expect(request).toHaveBeenCalledTimes(5)
    },
  )

  it("reports the latest web storage value, ignores unrelated events and unsubscribes", async () => {
    const page = new EventTarget()
    vi.stubGlobal("window", page)
    const { DIRTY_STORAGE_KEY: key, onDirtyChanged } = await openPage()
    const changed = vi.fn()
    const unsubscribe = onDirtyChanged(changed)
    const dispatch = (fields: Partial<StorageEvent>) =>
      page.dispatchEvent(
        Object.assign(new Event("storage"), {
          storageArea: localStorage,
          key,
          ...fields,
        }),
      )

    dispatch({ key: "other" })
    dispatch({ storageArea: null })
    expect(changed).not.toHaveBeenCalled()

    // 事件到达时，另一页面可能已经写入更新的 token。
    localStorage.setItem(key, "3")
    dispatch({ oldValue: "1", newValue: "2" })
    localStorage.removeItem(key)
    dispatch({ oldValue: "3", newValue: null })
    unsubscribe()
    dispatch({ oldValue: null, newValue: "4" })
    expect(changed.mock.calls).toEqual([
      [3, 1],
      [null, 3],
    ])
  })

  it("shares extension edits through chrome.storage.local and detaches the listener", async () => {
    type Listener = Parameters<typeof chrome.storage.onChanged.addListener>[0]
    const listeners = new Set<Listener>()
    const values = new Map<string, number>()
    const emit: Listener = (changes, area) => {
      for (const listener of listeners) listener(changes, area)
    }
    const local = {
      async get(key: string) {
        return { [key]: values.get(key) }
      },
      async set(items: Record<string, number>) {
        for (const [key, newValue] of Object.entries(items)) {
          const oldValue = values.get(key)
          values.set(key, newValue)
          emit({ [key]: { oldValue, newValue } }, "local")
        }
      },
      async remove(key: string) {
        const oldValue = values.get(key)
        values.delete(key)
        emit({ [key]: { oldValue } }, "local")
      },
    }
    const onChanged = {
      addListener: (fn: Listener) => listeners.add(fn),
      removeListener: (fn: Listener) => listeners.delete(fn),
    }
    vi.stubGlobal("chrome", { storage: { local, onChanged } })
    const page = await openPage()
    const worker = await openPage()
    const key = page.DIRTY_STORAGE_KEY
    const changed = vi.fn()
    const unsubscribe = page.onDirtyChanged(changed)

    emit({ [key]: { newValue: 1 } }, "sync")
    emit({ other: { newValue: 1 } }, "local")
    expect(changed).not.toHaveBeenCalled()

    const token = await worker.markDirtyAsync()
    expect(await page.getDirtyToken()).toBe(token)
    expect(localStorage.getItem(key)).toBeNull()
    await page.clearDirty()
    expect(await worker.getDirtyToken()).toBeNull()
    unsubscribe()
    await worker.markDirtyAsync()
    expect(changed.mock.calls).toEqual([
      [token, null],
      [null, token],
    ])
  })
})
