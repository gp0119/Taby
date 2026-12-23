import http from "node:http"
import type { AddressInfo } from "node:net"

export interface StoredWebdavFile {
  content: Buffer
  etag: string
  lastmod: string
}

export class MockWebdavServer {
  private server: http.Server | null = null
  private files = new Map<string, StoredWebdavFile>()
  private readCounts = new Map<string, number>()
  private putCounts = new Map<string, number>()
  private revision = 0
  public port = 0
  public statCount = 0
  public sendPutEtag = true

  private normalizePath(urlPath: string): string {
    const clean = decodeURIComponent(urlPath.split("?")[0] || "/")
    return clean.startsWith("/") ? clean : `/${clean}`
  }

  seedFile(filePath: string, content: string | Buffer) {
    const key = this.normalizePath(filePath)
    this.revision++
    const buf = Buffer.isBuffer(content)
      ? content
      : Buffer.from(content, "utf8")
    this.files.set(key, {
      content: buf,
      etag: `"mock-etag-${this.revision}"`,
      lastmod: new Date().toUTCString(),
    })
  }

  getFile(filePath: string): StoredWebdavFile | undefined {
    return this.files.get(this.normalizePath(filePath))
  }

  getReadCount(filePath: string): number {
    return this.readCounts.get(this.normalizePath(filePath)) ?? 0
  }

  getPutCount(filePath: string): number {
    return this.putCounts.get(this.normalizePath(filePath)) ?? 0
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const method = (req.method || "GET").toUpperCase()
      const key = this.normalizePath(req.url || "/")

      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        const body = Buffer.concat(chunks)

        if (method === "OPTIONS") {
          res.writeHead(200, {
            Allow: "OPTIONS, GET, PUT, DELETE, PROPFIND, MKCOL",
            DAV: "1, 2",
          })
          res.end()
          return
        }

        if (method === "MKCOL") {
          res.writeHead(201)
          res.end()
          return
        }

        if (method === "PUT") {
          this.revision++
          const etag = `"mock-etag-${this.revision}"`
          const lastmod = new Date().toUTCString()
          this.files.set(key, { content: body, etag, lastmod })
          this.putCounts.set(key, (this.putCounts.get(key) ?? 0) + 1)
          if (this.sendPutEtag) res.setHeader("ETag", etag)
          res.writeHead(201, { "Last-Modified": lastmod })
          res.end()
          return
        }

        if (method === "DELETE") {
          this.files.delete(key)
          res.writeHead(204)
          res.end()
          return
        }

        if (method === "PROPFIND") {
          this.statCount++
          const entry = this.files.get(key)
          if (!entry) {
            res.writeHead(404)
            res.end()
            return
          }
          const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>${key}</d:href>
    <d:propstat>
      <d:prop>
        <d:getlastmodified>${entry.lastmod}</d:getlastmodified>
        <d:getcontentlength>${entry.content.length}</d:getcontentlength>
        <d:getetag>${entry.etag}</d:getetag>
        <d:resourcetype/>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`
          res.writeHead(207, {
            "Content-Type": "application/xml; charset=utf-8",
          })
          res.end(xml)
          return
        }

        if (method === "GET") {
          const entry = this.files.get(key)
          if (!entry) {
            res.writeHead(404)
            res.end()
            return
          }
          this.readCounts.set(key, (this.readCounts.get(key) ?? 0) + 1)
          res.writeHead(200, {
            "Content-Type": "application/json",
            ETag: entry.etag,
            "Last-Modified": entry.lastmod,
          })
          res.end(entry.content)
          return
        }

        res.writeHead(405)
        res.end()
      })
    })

    await new Promise<void>((resolve) => {
      this.server!.listen(0, "127.0.0.1", () => {
        const addr = this.server!.address() as AddressInfo
        this.port = addr.port
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    if (!this.server) return
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve())
    })
    this.server = null
  }
}
