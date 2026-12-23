import { isChromeExtension, isEdgeExtension } from "@/utils/platform"

const PRIVATE_IPV4_PATTERN =
  /^(?:0\.0\.0\.0|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})$/

const LOCAL_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home",
  ".corp",
]

const WSRV_HOSTS = new Set(["wsrv.nl", "images.weserv.nl"])

export function isLocalOrPrivateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  if (!host) return true
  if (host === "localhost" || host.startsWith("[") || host.includes(":")) {
    return true
  }
  if (!host.includes(".")) return true
  if (LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true
  return PRIVATE_IPV4_PATTERN.test(host)
}

export function canUseExtensionFaviconCache() {
  return (
    (isChromeExtension || isEdgeExtension) &&
    typeof chrome !== "undefined" &&
    !!chrome.runtime?.getURL
  )
}

export function getFaviconFromCache(u: string) {
  if (!canUseExtensionFaviconCache()) {
    return getGoogleFavicon(u)
  }
  const url = new URL(chrome.runtime.getURL("/_favicon/"))
  url.searchParams.set("pageUrl", u)
  url.searchParams.set("size", "32")
  return url.toString()
}

export function getGoogleFavicon(url: string) {
  try {
    const parsed = new URL(url)
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      isLocalOrPrivateHost(parsed.hostname)
    ) {
      return ""
    }
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=32`
  } catch {
    return ""
  }
}

export function shouldUseWsrvFavicon(url: string) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (isLocalOrPrivateHost(host) || WSRV_HOSTS.has(host)) {
      return false
    }
    if (
      (host === "www.google.com" || host === "google.com") &&
      parsed.pathname === "/s2/favicons"
    ) {
      return false
    }
    const pathname = parsed.pathname.toLowerCase()
    if (pathname.endsWith(".ico") || pathname.endsWith(".cur")) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export function getWsrvFavicon(url: string) {
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}&page=-1&w=32&h=32&fit=cover`
}

export function getFaviconCandidates(
  favicon: string | undefined,
  pageUrl: string,
  options?: {
    useExtensionCache?: boolean
    buildExtensionCacheUrl?: (u: string) => string
  },
) {
  const candidates: string[] = []
  const pushUnique = (value?: string) => {
    const trimmed = value?.trim()
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed)
    }
  }

  const useExtensionCache =
    options?.useExtensionCache ?? canUseExtensionFaviconCache()
  const buildExtensionCacheUrl =
    options?.buildExtensionCacheUrl ?? getFaviconFromCache

  const getFallbackUrl = () => {
    if (!pageUrl) return ""
    if (useExtensionCache) {
      return buildExtensionCacheUrl(pageUrl)
    }
    return getGoogleFavicon(pageUrl)
  }

  const trimmedFavicon = favicon?.trim()
  if (trimmedFavicon) {
    if (shouldUseWsrvFavicon(trimmedFavicon)) {
      pushUnique(getWsrvFavicon(trimmedFavicon))
    }
    pushUnique(trimmedFavicon)
    pushUnique(getFallbackUrl())
    return candidates
  }

  if (!pageUrl) return candidates

  const googleUrl = getGoogleFavicon(pageUrl)
  if (googleUrl) {
    pushUnique(googleUrl)
    if (useExtensionCache) {
      pushUnique(buildExtensionCacheUrl(pageUrl))
    }
  } else if (useExtensionCache) {
    pushUnique(buildExtensionCacheUrl(pageUrl))
  }

  return candidates
}

export function isNewTabPage(url: string) {
  return url === "chrome://newtab/"
}

export function getDomain(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}
