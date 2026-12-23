import {
  SyncDataValidationError,
  validateSyncData,
} from "@/sync/validateSyncData"
import {
  hasPartialPatchDivergence,
  SYNC_DATA_TABLES,
  SyncPartialPatchDivergedError,
} from "@/sync/syncDiff.ts"
import type { UploadDataOptions } from "@/sync/syncProvider.ts"
import type { SyncData } from "@/type.ts"
import {
  ENABLE_GIST_GZIP_UPLOAD,
  GITHUB_API,
  GITEE_API,
  SYNC_LAST_REMOTE_UPDATED_AT,
  SYNC_LAST_ETAG,
} from "@/utils/constants.ts"
import type { GistConfig } from "@/sync/syncConfig.ts"
import {
  getSyncStateItem,
  removeSyncStateItems,
  setSyncStateItem,
} from "@/sync/syncStateStorage.ts"
import {
  compressGzipBase64,
  decompressGzipBase64,
  isGzipBase64,
} from "@/sync/compression.ts"
import LZString from "lz-string"

const { compressToUTF16, decompressFromUTF16 } = LZString

interface GistRawFile {
  content?: string
  truncated?: boolean
  raw_url?: string
}

interface GistRawResponse {
  id?: string
  description?: string
  updated_at?: string
  files: {
    spaces?: GistRawFile
    collections?: GistRawFile
    labels?: GistRawFile
    cards?: GistRawFile
    favicons?: GistRawFile
  }
}

class GistManager {
  private gistId: string

  constructor(
    private readonly config: GistConfig,
    private readonly onGistIdChange?: (gistId: string) => void | Promise<void>,
    private ignoreSyncedRemoteState = false,
  ) {
    this.gistId = config.gistId
  }

  private get API() {
    return this.config.type === "gitee" ? GITEE_API : GITHUB_API
  }

  private get ACCESS_TOKEN() {
    return this.config.accessToken
  }

  private get GIST_ID() {
    return this.gistId
  }

  private getStateKey(key: string) {
    return `${key}:${this.config.type}`
  }

  getTargetKey(): string {
    return this.GIST_ID ? `${this.config.type}:${this.GIST_ID}` : ""
  }

  // 上次同步看到的远端 updated_at（ISO 字符串）。读取用于冲突检测。
  async getLastRemoteUpdatedAt(): Promise<string> {
    if (this.ignoreSyncedRemoteState) return ""
    return await getSyncStateItem(this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT))
  }

  async getLastEtag(): Promise<string> {
    if (this.ignoreSyncedRemoteState) return ""
    return await getSyncStateItem(this.getStateKey(SYNC_LAST_ETAG))
  }

  // 在我们成功 push/pull 后调用，记录此时已知的远端版本，作为下次冲突检测的基准。
  // 保留原始 ETag（包含 W/ 前缀）：Gitee 服务端对 If-None-Match 做字面匹配，去掉 W/ 会导致无法命中 304。
  private async saveSyncedRemoteState(updatedAt?: string, etag?: string) {
    if (updatedAt) {
      await setSyncStateItem(
        this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT),
        updatedAt,
      )
    }
    if (etag) {
      await setSyncStateItem(this.getStateKey(SYNC_LAST_ETAG), etag)
    }
    // 本次已建立可信远端版本，解除切换目标时的忽略标记，确保随后保存 Base 能读到最新版本号
    if (updatedAt || etag) {
      this.ignoreSyncedRemoteState = false
    }
  }

  async clearSyncedRemoteState() {
    await removeSyncStateItems([
      this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT),
      this.getStateKey(SYNC_LAST_ETAG),
    ])
  }

  private buildHeaders(
    extra: Record<string, string> = {},
  ): Record<string, string> {
    if (this.config.type === "gitee") {
      // Gitee 的 Gist API 用 token 风格鉴权，且不识别 GitHub 的 vnd.github / api-version 头。
      return {
        Accept: "application/json",
        Authorization: `token ${this.ACCESS_TOKEN}`,
        "Content-Type": "application/json",
        ...extra,
      }
    }
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...extra,
    }
  }

  // 通用 fetch；返回 { data, response } 让上层能读 ETag 等 header
  private async rawRequest(options: {
    endpoint: string
    method: "GET" | "POST" | "PATCH" | "DELETE"
    body?: any
    extraHeaders?: Record<string, string>
    treatNotModified?: boolean
  }): Promise<{ response: Response; data?: any }> {
    if (!this.ACCESS_TOKEN) {
      throw new Error("未设置 Token")
    }
    const { endpoint, method, body, extraHeaders, treatNotModified } = options
    const response = await fetch(`${this.API}${endpoint}`, {
      method,
      headers: this.buildHeaders(extraHeaders),
      body: body ? JSON.stringify(body) : undefined,
    })
    if (treatNotModified && response.status === 304) {
      return { response }
    }
    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`Gist API error: ${response.status} ${errorText}`)
    }
    const data = await response.json()
    return { response, data }
  }

  // 仅返回数据的兼容接口（保留给少数不关心 header 的调用方）
  async request<T>(options: {
    endpoint: string
    method: "GET" | "POST" | "PATCH" | "DELETE"
    body?: any
  }): Promise<T> {
    const { data } = await this.rawRequest(options)
    return data as T
  }

  private async buildFiles(data: Partial<SyncData>, method: "POST" | "PATCH") {
    const files: Record<string, { content: string }> = {}
    for (const key of SYNC_DATA_TABLES) {
      const rows = data[key]
      // 新建时省略空表，更新时必须发送空数组才能清空远端旧数据。
      if (!rows || (method === "POST" && !rows.length)) continue
      const json = JSON.stringify(rows)
      const content = ENABLE_GIST_GZIP_UPLOAD
        ? await compressGzipBase64(json)
        : compressToUTF16(json)
      files[key] = { content }
    }
    return files
  }

  private async resolveFileContent(
    file?: GistRawFile,
  ): Promise<string | undefined> {
    if (!file) return undefined
    if (!file.truncated) {
      if (typeof file.content !== "string") {
        throw new SyncDataValidationError("Gist file content is missing")
      }
      return file.content
    }
    if (!file.raw_url) {
      throw new Error("Gist file is truncated and missing raw_url")
    }
    const response = await fetch(file.raw_url)
    if (!response.ok) {
      throw new Error(`Failed to fetch truncated Gist file: ${response.status}`)
    }
    return await response.text()
  }

  private async parseFiles(files: GistRawResponse["files"]): Promise<SyncData> {
    if (!files?.spaces)
      throw new SyncDataValidationError("Missing sync spaces file")
    const [spacesRaw, collectionsRaw, labelsRaw, cardsRaw, faviconsRaw] =
      await Promise.all([
        this.resolveFileContent(files.spaces),
        this.resolveFileContent(files.collections),
        this.resolveFileContent(files.labels),
        this.resolveFileContent(files.cards),
        this.resolveFileContent(files.favicons),
      ])
    const [spaces, collections, labels, cards, favicons] = await Promise.all([
      this.parseCompressed(spacesRaw),
      this.parseCompressed(collectionsRaw),
      this.parseCompressed(labelsRaw),
      this.parseCompressed(cardsRaw),
      this.parseCompressed(faviconsRaw),
    ])
    const data = { spaces, collections, labels, cards, favicons }
    validateSyncData(data)
    return data
  }

  async createGist(data: SyncData) {
    const files = await this.buildFiles(data, "POST")
    const { response, data: body } = await this.rawRequest({
      endpoint: "/gists",
      method: "POST",
      body: { description: "Taby Backup", public: false, files },
    })
    const etag = response.headers.get("ETag") ?? undefined
    await this.saveSyncedRemoteState(body?.updated_at, etag)
    return body.id as string
  }

  async updateGist(data: Partial<SyncData>, options?: UploadDataOptions) {
    if (!this.GIST_ID) {
      throw new Error("未设置 Gist ID")
    }
    const files = await this.buildFiles(data, "PATCH")
    if (Object.keys(files).length === 0) return
    const { response, data: body } = await this.rawRequest({
      endpoint: `/gists/${this.GIST_ID}`,
      method: "PATCH",
      body: { files },
    })

    const isPartialPatch =
      options?.expectedFullData !== undefined &&
      SYNC_DATA_TABLES.some((table) => data[table] === undefined)

    if (isPartialPatch) {
      if (!body?.files) {
        throw new SyncPartialPatchDivergedError()
      }
      let remoteAfterPatch: SyncData
      try {
        remoteAfterPatch = await this.parseFiles(body.files)
      } catch {
        throw new SyncPartialPatchDivergedError()
      }
      if (
        hasPartialPatchDivergence(
          data,
          remoteAfterPatch,
          options.expectedFullData!,
        )
      ) {
        // 并发期间其它设备修改了未上传的表：不提交新 ETag/updatedAt，交由上层重新检测并三方合并
        throw new SyncPartialPatchDivergedError()
      }
    }

    const etag = response.headers.get("ETag") ?? undefined
    await this.saveSyncedRemoteState(body?.updated_at, etag)
    return body
  }

  // 仅用于上传前的冲突检测：尽量利用 If-None-Match 让服务端返回 304 不传 body。
  // 注意：这里**不会**自动写入 lastSeen / etag —— 只有在调用方据此采取行动后再决定是否落库。
  async fetchGistMeta(options: { forceRead?: boolean } = {}): Promise<{
    notModified: boolean
    updatedAt?: string
    etag?: string
    data?: SyncData
  }> {
    if (!this.GIST_ID) {
      throw new Error("未设置 Gist ID")
    }
    const lastEtag = await this.getLastEtag()
    const extraHeaders: Record<string, string> = {}
    if (lastEtag && !options.forceRead) extraHeaders["If-None-Match"] = lastEtag

    const { response, data: body } = await this.rawRequest({
      endpoint: `/gists/${this.GIST_ID}`,
      method: "GET",
      extraHeaders,
      treatNotModified: true,
    })
    if (response.status === 304) {
      return { notModified: true }
    }
    return {
      notModified: false,
      updatedAt: body?.updated_at,
      etag: response.headers.get("ETag") ?? undefined,
      data: await this.parseFiles(body.files),
    }
  }

  async fetchRemoteMeta(options: { forceRead?: boolean } = {}) {
    return this.fetchGistMeta(options)
  }

  // 由 syncManager 在用户解决冲突后调用，把已知的远端版本提升到给定值
  async commitSyncedRemoteState(updatedAt?: string, etag?: string) {
    await this.saveSyncedRemoteState(updatedAt, etag)
  }

  private async parseCompressed(content: string | undefined): Promise<any[]> {
    if (content === undefined) return []
    let decompressed: string | null
    try {
      decompressed = isGzipBase64(content)
        ? await decompressGzipBase64(content)
        : decompressFromUTF16(content)
    } catch (err) {
      throw new SyncDataValidationError(
        `Invalid compressed sync file: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    if (!decompressed)
      throw new SyncDataValidationError("Invalid compressed sync file")
    let data: unknown
    try {
      data = JSON.parse(decompressed)
    } catch (err) {
      throw new SyncDataValidationError(
        `Invalid sync JSON content: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    if (!Array.isArray(data))
      throw new SyncDataValidationError("Invalid sync file: expected an array")
    return data
  }

  async uploadData(data: Partial<SyncData>, options?: UploadDataOptions) {
    if (!this.GIST_ID) {
      this.gistId = await this.createGist(data as SyncData)
      await this.onGistIdChange?.(this.gistId)
    } else {
      await this.updateGist(data, options)
    }
    return this.GIST_ID
  }

  async fetchGistVersions() {
    if (!this.GIST_ID) {
      throw new Error("未设置 Gist ID")
    }
    const res = await this.request<
      Array<{
        version: string
        committed_at: string
        url: string
      }>
    >({
      endpoint: `/gists/${this.GIST_ID}/commits`,
      method: "GET",
    })
    return res.map((item) => ({
      version: item.version,
      committedAt: item.committed_at,
      url: item.url,
    }))
  }

  async fetchGistByVersion(version: string) {
    if (!this.GIST_ID) {
      throw new Error("未设置 Gist ID")
    }
    const res = await this.request<GistRawResponse>({
      endpoint: `/gists/${this.GIST_ID}/${version}`,
      method: "GET",
    })
    return await this.parseFiles(res.files)
  }
}

export const createGistManager = (
  config: GistConfig,
  onGistIdChange?: (gistId: string) => void | Promise<void>,
  ignoreSyncedRemoteState = false,
) => new GistManager(config, onGistIdChange, ignoreSyncedRemoteState)
