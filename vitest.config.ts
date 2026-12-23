import { loadEnv } from "vite"
import { defineConfig } from "vitest/config"
import { sharedResolve } from "./vite.shared.ts"

export default defineConfig(({ mode }) => ({
  resolve: sharedResolve,
  test:
    mode === "live"
      ? {
          include: ["tests/live/**/*.test.ts"],
          env: loadEnv(mode, process.cwd(), "TABY_TEST_"),
          testTimeout: 120_000,
        }
      : { include: ["tests/unit/**/*.test.ts"] },
}))
