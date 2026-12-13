import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte({ compilerOptions: { runes: true } })],
  test: {
    environment: "node",
    include: ["tests-core/**/*.test.ts"],
    setupFiles: ["tests-core/setup-dom.ts"],
  },
});
