import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const root = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [svelte({ compilerOptions: { runes: true } })],
  resolve: {
    alias: {
      $core: root("./src/lib/core"),
      $stores: root("./src/lib/stores"),
      $ui: root("./src/lib/ui"),
      $features: root("./src/lib/features"),
      $data: root("./src/scripts/data"),
    },
  },
  test: {
    environment: "node",
    include: ["tests-core/**/*.test.ts"],
    setupFiles: ["tests-core/setup-dom.ts"],
  },
});
