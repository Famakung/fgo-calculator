import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      $core: root("./src/lib/core"),
      $data: root("./src/scripts/data"),
    },
  },
  test: {
    environment: "node",
    include: ["tests-core/**/*.test.ts"],
  },
});
