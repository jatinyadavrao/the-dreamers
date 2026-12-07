import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit tests (Next.js guide: node_modules/next/dist/docs/01-app/02-guides/testing/vitest.md).
// Files run in Node by default; a file that renders React says so with `// @vitest-environment jsdom`.
export default defineConfig({
  plugins: [react()],
  resolve: {
    // the "@/..." imports, from tsconfig.json
    tsconfigPaths: true,
    alias: {
      // Next.js resolves "server-only" itself; under Vitest it is an empty module
      "server-only": fileURLToPath(new URL("./test/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./test/setup.ts"],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
