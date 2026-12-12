import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  // Runes everywhere: the compiler rejects legacy Svelte 4 syntax in any component.
  compilerOptions: { runes: true },
  kit: {
    adapter: adapter({ pages: "dist", assets: "dist", fallback: undefined, precompress: false, strict: true }),
    paths: { base: "/fgo-calculator" },
    files: { assets: "public" },
    alias: {
      $core: "src/lib/core",
      $stores: "src/lib/stores",
      $ui: "src/lib/ui",
      $features: "src/lib/features",
      $data: "src/scripts/data",
    },
  },
};

export default config;
