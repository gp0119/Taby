import { describe, expect, it } from "vitest"
import {
  getFaviconCandidates,
  getWsrvFavicon,
  isLocalOrPrivateHost,
  shouldUseWsrvFavicon,
} from "@/utils"

const mockExtensionCache = (u: string) =>
  `chrome-extension://test/_favicon/?pageUrl=${encodeURIComponent(u)}&size=32`

describe("favicon URL routing and fallback", () => {
  it("detects local and private hostnames", () => {
    for (const host of [
      "localhost",
      "dev.localhost",
      "printer.local",
      "jira.internal",
      "intranet",
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.10",
      "169.254.1.2",
      "100.64.0.1",
      "[::1]",
    ]) {
      expect(isLocalOrPrivateHost(host), host).toBe(true)
    }
    for (const host of [
      "github.com",
      "172.32.0.1",
      "100.128.0.1",
      "192.169.1.1",
    ]) {
      expect(isLocalOrPrivateHost(host), host).toBe(false)
    }
  })

  it("skips wsrv.nl for .ico, private hosts, and existing proxy URLs", () => {
    expect(shouldUseWsrvFavicon("https://github.com/favicon.ico")).toBe(false)
    expect(shouldUseWsrvFavicon("https://github.com/favicon.ICO?v=2")).toBe(
      false,
    )
    expect(shouldUseWsrvFavicon("http://192.168.1.2:8080/icon.png")).toBe(false)
    expect(shouldUseWsrvFavicon("http://localhost:3000/logo.svg")).toBe(false)
    expect(shouldUseWsrvFavicon("https://wsrv.nl/?url=example.com/a.png")).toBe(
      false,
    )
    expect(
      shouldUseWsrvFavicon(
        "https://www.google.com/s2/favicons?domain=github.com&sz=32",
      ),
    ).toBe(false)

    expect(
      shouldUseWsrvFavicon(
        "https://github.githubassets.com/favicons/favicon.svg",
      ),
    ).toBe(true)
    expect(shouldUseWsrvFavicon("https://example.com/icon.png?a=1&b=2")).toBe(
      true,
    )
  })

  it("encodes query parameters and omits default=1 in wsrv.nl URLs", () => {
    const raw = "https://example.com/icon.png?a=1&b=2"
    const wsrv = getWsrvFavicon(raw)
    expect(wsrv).toBe(
      `https://wsrv.nl/?url=${encodeURIComponent(raw)}&page=-1&w=32&h=32&fit=cover`,
    )
    expect(wsrv).not.toContain("default=1")
  })

  it("uses wsrv -> raw -> extension cache for public png/svg favicons", () => {
    const icon = "https://vuejs.org/logo.svg"
    const page = "https://vuejs.org/"
    expect(
      getFaviconCandidates(icon, page, {
        useExtensionCache: true,
        buildExtensionCacheUrl: mockExtensionCache,
      }),
    ).toEqual([getWsrvFavicon(icon), icon, mockExtensionCache(page)])
  })

  it("loads .ico and intranet favicons directly without wsrv.nl", () => {
    const ico = "https://github.com/favicon.ico?v=1"
    expect(
      getFaviconCandidates(ico, "https://github.com/", {
        useExtensionCache: false,
      }),
    ).toEqual([
      ico,
      "https://www.google.com/s2/favicons?domain=github.com&sz=32",
    ])

    const intranetIcon = "http://192.168.1.10/icon.png"
    const intranetPage = "http://192.168.1.10/"
    expect(
      getFaviconCandidates(intranetIcon, intranetPage, {
        useExtensionCache: false,
      }),
    ).toEqual([intranetIcon])
    expect(
      getFaviconCandidates(intranetIcon, intranetPage, {
        useExtensionCache: true,
        buildExtensionCacheUrl: mockExtensionCache,
      }),
    ).toEqual([intranetIcon, mockExtensionCache(intranetPage)])
  })

  it("keeps custom data URI first and falls back cleanly", () => {
    const dataUri = "data:image/png;base64,iVBORw0KGgo="
    expect(
      getFaviconCandidates(dataUri, "https://example.com/", {
        useExtensionCache: false,
      }),
    ).toEqual([
      dataUri,
      "https://www.google.com/s2/favicons?domain=example.com&sz=32",
    ])
  })

  it("handles missing favicon for public pages, chrome:// pages, and intranet pages", () => {
    expect(
      getFaviconCandidates(undefined, "https://example.com/", {
        useExtensionCache: true,
        buildExtensionCacheUrl: mockExtensionCache,
      }),
    ).toEqual([
      "https://www.google.com/s2/favicons?domain=example.com&sz=32",
      mockExtensionCache("https://example.com/"),
    ])

    expect(
      getFaviconCandidates(undefined, "chrome://extensions/", {
        useExtensionCache: true,
        buildExtensionCacheUrl: mockExtensionCache,
      }),
    ).toEqual([mockExtensionCache("chrome://extensions/")])

    expect(
      getFaviconCandidates(undefined, "http://localhost:5173/", {
        useExtensionCache: false,
      }),
    ).toEqual([])
  })
})
