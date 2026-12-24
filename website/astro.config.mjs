import { defineConfig } from "astro/config"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  site: "https://gettaby.noters.cn",
  base: process.env.PAGES_BASE_PATH || "/",
  trailingSlash: "always",
  vite: {
    plugins: [tailwindcss()],
    // Keep the extension's Tailwind 3 PostCSS config out of the site build.
    css: { postcss: { plugins: [] } },
    server: { fs: { allow: [".", "../src/assets", "../screenshots"] } },
  },
})
