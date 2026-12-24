import type { APIRoute } from "astro"
import { base, documents } from "../links"

export const GET: APIRoute = ({ site }) => {
  const paths = ["", "en/", ...documents.map((doc) => doc + "/")]
  const urls = paths.map((path) => `<url><loc>${new URL(base + path, site)}</loc></url>`)
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>`, { headers: { "Content-Type": "application/xml" } })
}
