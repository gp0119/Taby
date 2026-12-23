import type { SyncData } from "@/type.ts"
import {
  SYNC_LAST_ETAG,
  SYNC_LAST_REMOTE_UPDATED_AT,
  SYNC_WEBDAV_PASSWORD,
  SYNC_WEBDAV_USERNAME,
} from "@/utils/constants.ts"
import {
  buildWebdavLocation,
  buildWebdavUrl,
  getWebdavConfig,
} from "@/sync/webdavConfig.ts"
import type { WebdavConfig, WebdavCredential } from "@/sync/webdavConfig.ts"
import {
  SyncDataValidationError,
  validateSyncData,
} from "@/sync/validateSyncData"
import {
  getSyncStateItem,
  removeSyncStateItems,
  setSyncStateItem,
} from "@/sync/syncStateStorage.ts"
import {
  decodeSyncContent,
  decompressGzipBase64,
  isGzipBase64,
} from "@/sync/compression.ts"
import { hasLocalStorage } from "@/utils/platform.ts"
import {
  AuthType,
  createClient,
  type FileStat,
  type ResponseDataDetailed,
  type WebDAVClient,
} from "webdav"

interface WebdavPayload {
  version: 1 | 2
  updatedAt: string
  encoding?: "gzip-base64"
  data: SyncData | string
}

class WebdavManager {
  private readyDirectoryKey = ""

  constructor(
    private readonly config: WebdavConfig,
    private readonly credential: WebdavCredential,
  ) {}

  private get URL() {
    return buildWebdavUrl(this.config)
  }

  private get USERNAME() {
    return this.credential.username
  }

  private get PASSWORD() {
    return this.credential.password
  }

  private getStateKey(key: string) {
    return `${key}:webdav:${encodeURIComponent(this.URL)}:${encodeURIComponent(
      this.USERNAME,
    )}`
  }

  getTargetKey(): string {
    return this.URL
      ? `webdav:${encodeURIComponent(this.URL)}:${encodeURIComponent(
          this.USERNAME,
        )}`
      : ""
  }

  private connect() {
    const location = buildWebdavLocation(this.config)
    if (!location) {
      throw new Error("未设置 WebDAV Host")
    }
    const hasCredentials = !!(this.USERNAME || this.PASSWORD)
    return {
      client: createClient(location.baseUrl, {
        authType: hasCredentials ? AuthType.Auto : AuthType.None,
        username: this.USERNAME,
        password: this.PASSWORD,
      }),
      directoryPath: location.directoryPath,
      filePath: location.filePath,
    }
  }

  async getLastRemoteUpdatedAt(): Promise<string> {
    return await getSyncStateItem(this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT))
  }

  async getLastEtag(): Promise<string> {
    return this.normalizeEtag(
      await getSyncStateItem(this.getStateKey(SYNC_LAST_ETAG)),
    )
  }

  // PUT 返回带引号的原始 ETag，stat 已去掉引号。两种来源统一做弱比较。
  private normalizeEtag(etag: string): string {
    return etag.trim().replace(/^W\//, "").replace(/^"|"$/g, "")
  }

  async clearSyncedRemoteState() {
    await removeSyncStateItems([
      this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT),
      this.getStateKey(SYNC_LAST_ETAG),
    ])
  }

  async commitSyncedRemoteState(updatedAt?: string, etag?: string) {
    await this.saveSyncedRemoteState(updatedAt, etag)
  }

  private async saveSyncedRemoteState(updatedAt?: string, etag?: string) {
    if (updatedAt) {
      await setSyncStateItem(
        this.getStateKey(SYNC_LAST_REMOTE_UPDATED_AT),
        updatedAt,
      )
    }
    if (etag) {
      await setSyncStateItem(
        this.getStateKey(SYNC_LAST_ETAG),
        this.normalizeEtag(etag),
      )
    }
  }

  private async parsePayload(payload: unknown): Promise<{
    updatedAt?: string
    data: SyncData
  }> {
    if (!payload || typeof payload !== "object")
      throw new SyncDataValidationError("Invalid WebDAV payload")
    const maybePayload = payload as Partial<WebdavPayload>
    if (maybePayload.data !== undefined) {
      let rawData: unknown = maybePayload.data
      if (typeof rawData === "string" && isGzipBase64(rawData)) {
        try {
          rawData = JSON.parse(await decompressGzipBase64(rawData))
        } catch (err) {
          throw new SyncDataValidationError(
            `Invalid compressed WebDAV payload: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
      return {
        updatedAt: maybePayload.updatedAt,
        data: this.normalizeData(rawData),
      }
    }
    return {
      data: this.normalizeData(payload),
    }
  }

  private normalizeData(data: unknown): SyncData {
    validateSyncData(data)
    return data
  }

  private normalizeDate(value: string | null) {
    if (!value) return undefined
    const timestamp = Date.parse(value)
    return Number.isNaN(timestamp) ? value : new Date(timestamp).toISOString()
  }

  private isNotNewer(remoteUpdatedAt: string, lastSeen: string) {
    const remoteTime = Date.parse(remoteUpdatedAt)
    const lastSeenTime = Date.parse(lastSeen)
    if (!Number.isNaN(remoteTime) && !Number.isNaN(lastSeenTime)) {
      return remoteTime <= lastSeenTime
    }
    return remoteUpdatedAt <= lastSeen
  }

  private isNotFoundError(error: unknown) {
    if (typeof error !== "object" || error === null || !("status" in error)) {
      return false
    }
    const status = Number((error as { status?: unknown }).status)
    return status === 404
  }

  private async statFile(client: WebDAVClient, filePath: string) {
    const stat = await client.stat(filePath)
    return "data" in stat
      ? (stat as ResponseDataDetailed<FileStat>).data
      : (stat as FileStat)
  }

  private async ensureDirectory(client: WebDAVClient, directoryPath: string) {
    const directoryKey = this.getStateKey("directory")
    if (this.readyDirectoryKey === directoryKey) return
    await client.createDirectory(directoryPath, { recursive: true })
    this.readyDirectoryKey = directoryKey
  }

  async uploadData(data: Partial<SyncData>) {
    const { client, directoryPath, filePath } = this.connect()
    if (directoryPath) {
      await this.ensureDirectory(client, directoryPath)
    }
    const updatedAt = new Date().toISOString()
    const payload: WebdavPayload = {
      version: 1,
      updatedAt,
      data: this.normalizeData(data),
    }
    const response = await client.customRequest(filePath, {
      method: "PUT",
      data: JSON.stringify(payload),
      headers: {
        "Content-Type": "application/json",
      },
    })
    const etag = this.normalizeEtag(response.headers.get("ETag") ?? "")
    if (etag) {
      await this.saveSyncedRemoteState(
        this.normalizeDate(response.headers.get("Last-Modified")) || updatedAt,
        etag,
      )
      return this.URL
    }
    // 部分服务不返回 ETag，或未通过 CORS 暴露该响应头。
    try {
      const stat = await this.statFile(client, filePath)
      await this.saveSyncedRemoteState(
        this.normalizeDate(stat.lastmod) || updatedAt,
        typeof stat.etag === "string" ? stat.etag : undefined,
      )
    } catch {
      await this.saveSyncedRemoteState(updatedAt)
    }
    return this.URL
  }

  async fetchRemoteMeta(options: { forceRead?: boolean } = {}): Promise<{
    notModified: boolean
    updatedAt?: string
    etag?: string
    data?: SyncData
  }> {
    const { client, filePath } = this.connect()
    const lastEtag = await this.getLastEtag()
    const lastSeen = await this.getLastRemoteUpdatedAt()
    let remoteEtag: string | undefined
    let remoteUpdatedAt: string | undefined
    try {
      const stat = await this.statFile(client, filePath)
      this.readyDirectoryKey = this.getStateKey("directory")
      remoteEtag =
        typeof stat.etag === "string"
          ? this.normalizeEtag(stat.etag)
          : undefined
      remoteUpdatedAt = this.normalizeDate(stat.lastmod)
      if (
        !options.forceRead &&
        lastEtag &&
        remoteEtag &&
        lastEtag === remoteEtag
      ) {
        return { notModified: true }
      }
      if (
        !options.forceRead &&
        !(lastEtag && remoteEtag) &&
        remoteUpdatedAt &&
        lastSeen &&
        this.isNotNewer(remoteUpdatedAt, lastSeen)
      ) {
        return { notModified: true }
      }
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return { notModified: false }
      }
      throw error
    }

    const rawContent = await client.getFileContents(filePath, {
      format: "binary",
    })
    let parsedJson: unknown
    try {
      const decodedText = await decodeSyncContent(
        rawContent as ArrayBuffer | Uint8Array | string,
      )
      parsedJson = JSON.parse(decodedText)
    } catch (err) {
      throw new SyncDataValidationError(
        `Invalid WebDAV sync file content: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    const payload = await this.parsePayload(parsedJson)
    return {
      notModified: false,
      updatedAt: remoteUpdatedAt || payload.updatedAt,
      etag: remoteEtag,
      data: payload.data,
    }
  }
}

export const createWebdavManager = (
  config: WebdavConfig = getWebdavConfig(),
  credential: WebdavCredential = {
    username: hasLocalStorage()
      ? localStorage.getItem(SYNC_WEBDAV_USERNAME) || ""
      : "",
    password: hasLocalStorage()
      ? localStorage.getItem(SYNC_WEBDAV_PASSWORD) || ""
      : "",
  },
) => new WebdavManager(config, credential)
