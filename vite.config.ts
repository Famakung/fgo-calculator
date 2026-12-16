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
      version: { pollInterval: 0 },
    }),
  ],
  server: { port: 3000 },
  preview: { port: 3000 },
  worker: { format: "es" },
});
