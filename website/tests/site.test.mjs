import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"

const guides = ["gist/", "gitee/", "webdav/"]
const pages = ["", "en/", ...guides, "policy/", "CHANGELOG/", "SYNC/", "README/"]
const read = (page) => readFileSync(`dist/${page}index.html`, "utf8")
const base = (process.env.PAGES_BASE_PATH || "").replace(/\/$/, "") + "/"
const site = "https://gettaby.noters.cn/"
const edge = "https://microsoftedge.microsoft.com/addons/detail/lamdlnbjndcnmieiclablloigjidalbn"

test("built links, stylesheets and screenshots resolve within the deployment path", () => {
  for (const page of pages) {
    const html = read(page)
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https:|data:image\/|mailto:|#)/.test(url)) continue
      assert.ok(url.startsWith(base), `${page} points outside ${base}: ${url}`)
      const local = url.split("#")[0].slice(base.length) + (url.endsWith("/") ? "index.html" : "")
      assert.ok(existsSync("dist/" + local), `${page} missing ${url}`)
    }
  }
  assert.match(read("gist/"), /<img [^>]*step1\./)
  assert.doesNotMatch(read("gist/"), /<img [^>]*step[2-5]\./)
})

test("all sync guides are linked and identify the current service", () => {
  for (const page of ["", "en/", "README/", "SYNC/", ...guides]) {
    const html = read(page)
    for (const guide of guides) {
      assert.ok(html.includes(`href="${base}${guide}"`), `${page} missing ${guide}`)
    }
    if (!guides.includes(page)) continue
    assert.ok(html.includes(`href="${base}SYNC/"`))
    const nav = html.match(/<nav [^>]*aria-label="切换同步教程"[^>]*>([\s\S]*?)<\/nav>/)?.[1]
    assert.ok(nav)
    const links = nav.match(/<a [^>]*>/g) ?? []
    assert.deepEqual(links.map((a) => a.match(/href="([^"]+)"/)?.[1]), guides.map((g) => base + g))
    for (const link of links) {
      assert.equal(link.includes('aria-current="page"'), link.includes(`href="${base}${page}"`))
    }
    assert.match(html, /href="#connect"[\s\S]+下载会覆盖[\s\S]+id="connect"[\s\S]+下载远程数据/)
  }
})

test("sync diagrams are static, labeled and independent of external fonts", () => {
  const html = read("SYNC/")
  assert.doesNotMatch(html, /language-mermaid|flowchart TD/)
  const diagrams = [...html.matchAll(/src="data:image\/svg\+xml;base64,([^"]+)"/g)]
    .map(([, encoded]) => Buffer.from(encoded, "base64").toString())
  assert.equal(diagrams.length, 2)
  assert.match(diagrams[0], /需要合并？/)
  assert.match(diagrams[0], /按需上传本地变更/)
  assert.match(diagrams[1], /应用合并结果并按需上传/)
  for (const svg of diagrams) assert.doesNotMatch(svg, /@import|<script|>[A-Z]<\/text>/)
})

test("sitemap, metadata and footer links match the published pages", () => {
  const sitemap = readFileSync("dist/sitemap.xml", "utf8")
  assert.equal(sitemap.match(/<loc>/g)?.length, pages.length)
  for (const page of pages) {
    const html = read(page)
    const url = site + page
    assert.ok(sitemap.includes(`<loc>${url}</loc>`))
    assert.ok(html.includes(`rel="sitemap" type="application/xml" href="${site}sitemap.xml"`))
    assert.ok(html.includes(`rel="canonical" href="${url}"`))
    assert.ok(html.includes(`property="og:url" content="${url}"`))
    const image = ["en/", "policy/"].includes(page) ? "share-en.png" : "share.png"
    assert.ok(html.includes(`property="og:image" content="${site}${image}"`))
    const png = readFileSync("dist/" + image)
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
    const footer = html.split("<footer>")[1].split("</footer>")[0]
    assert.ok(footer.includes(`href="${edge}"`))
    assert.ok(footer.includes('href="https://github.com/gp0119/Taby/issues/new"'))
  }
  assert.doesNotMatch(read("README/"), /Taby · Taby/)
  assert.ok(read("README/").split("<footer>")[0].includes(edge))
})

test("both homepages include the collection illustration and working product links", () => {
  for (const [page, lang] of [
    ["", "zh-CN"],
    ["en/", "en"],
  ]) {
    const html = read(page)
    assert.ok(html.includes(`<html lang="${lang}">`))
    assert.ok(html.includes(`href="${base}${page ? "" : "en/"}"`))
    assert.ok(html.includes(`hreflang="en" href="${site}en/"`))
    assert.ok(html.includes(`hreflang="zh-CN" href="${site}"`))
    assert.ok(html.includes(`hreflang="x-default" href="${site}"`))
    assert.equal(html.split("<footer>")[0].split(`href="${edge}"`).length - 1, 2)
    assert.equal(html.match(/<summary\b/g)?.length, 7)
    assert.ok(html.includes(page ? "Save a window of tabs" : "把打开的标签页整理起来"))
    assert.match(html, /href="https:\/\/taby\.noters\.cn\/"/)
    assert.match(html, /href="https:\/\/chromewebstore\.google\.com\/detail\/taby\//)
    assert.doesNotMatch(html, /<iframe|demo\.html|taby-app|\.demo-build/)
    assert.ok(html.includes(page ? "Replay animation" : "重播动画"))
    assert.ok(html.includes(page ? "Search across all spaces" : "全局搜索与标签筛选"))
    assert.ok(html.includes("Ctrl + F"))
    assert.doesNotMatch(html, /⌘ K|<button[^>]*class="result"/)
    assert.equal(html.match(/class="collection"/g)?.length, 3)
    const sites = [...html.matchAll(/data-site="([^"]+)"/g)].map((match) => match[1])
    assert.deepEqual(sites, [
      "figma", "dribbble", "pinterest",
      "github", "gitlab", "docker",
      "youtube", "spotify", "twitch",
    ])
    assert.equal(html.match(/class="site-card"/g)?.length, sites.length)
    const domains = [...html.matchAll(/class="domain"[^>]*>([^<]+)</g)].map((match) => match[1])
    assert.deepEqual(domains, [
      "figma.com", "dribbble.com", "pinterest.com",
      "github.com", "gitlab.com", "docker.com",
      "youtube.com", "spotify.com", "twitch.tv",
    ])
  }
})

test("the homepage has no app bundle or screenshot dependency", () => {
  for (const path of ["", "en/"]) {
    const html = read(path)
    assert.doesNotMatch(html, /(?:src|href)="[^"]*\/demo\.[\w-]+\.(js|css)"/)
    assert.doesNotMatch(html, /(?:src|href)="[^"]*\/img[1-5]\./)
  }
  assert.equal(existsSync("dist/demo.html"), false)
})
