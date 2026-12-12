import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// SvelteKit 3 config lives here, not in svelte.config.js (removed in 3.0).
export default defineConfig({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      // Runes everywhere: the compiler rejects legacy Svelte 4 syntax in any component.
      compilerOptions: { runes: true },
      adapter: adapter({ pages: "dist", assets: "dist", fallback: undefined, precompress: false, strict: true }),
      paths: { base: "/fgo-calculator" },
      files: { assets: "public" },
      alias: {
        // `$lib` is no longer generated automatically in SvelteKit 3; re-adding it here keeps the
        // existing imports resolving (the plugin allows a user alias for a removed module).
        // shortcut: `alias` is deprecated in 3.x (works, warns); migrate to package.json `imports`
        // with `#core`/`#stores`/… when SvelteKit 4 removes it.
        $lib: "src/lib",
        $core: "src/lib/core",
        $stores: "src/lib/stores",
        $ui: "src/lib/ui",
        $features: "src/lib/features",
        $data: "src/scripts/data",
      },
    }),
  ],
  server: { port: 3000 },
  preview: { port: 3000 },
  worker: { format: "es" },
});
