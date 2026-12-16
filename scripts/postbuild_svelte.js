#!/usr/bin/env node
/**
 * scripts/postbuild_svelte.js
 *
 * Post-build step for the SvelteKit static build. Runs after `vite build`:
 *   1. Stamps `__FGO_SW_VERSION__` / `__FGO_MEDIA_VERSION__` into `dist/sw.js`
 *      (data manifest version + IMAGE_VERSION, matching the pre-rewrite hook).
 *   2. Injects the auto-hash CSP `<meta>` into `dist/index.html` via
 *      `scripts/csp_meta.js`. Fail-closed: throws when the charset meta is
 *      missing or no inline script was hashed.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IMAGE_VERSION } from "../src/scripts/constants.js";
import { injectCspMeta } from "./csp_meta.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const distDir = path.join(root, "dist");

function stampServiceWorker() {
  const swPath = path.join(distDir, "sw.js");
  if (!fs.existsSync(swPath)) return;
  let swVersion = String(Date.now());
  const manifestPath = path.join(distDir, "data", "manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (manifest?.version) swVersion = `${manifest.version}-${swVersion.slice(-6)}`;
    } catch {
      /* ignore unreadable manifest — fall back to the timestamp */
    }
  }
  const sw = fs
    .readFileSync(swPath, "utf8")
    .replace("__FGO_SW_VERSION__", swVersion)
    .replace("__FGO_MEDIA_VERSION__", `v${IMAGE_VERSION}`);
  fs.writeFileSync(swPath, sw);
}

function emitBuildIdJson(html) {
  const match = html.match(/<html\b[^>]*\bdata-build-id=["']?(\d+)["']?/i);
  if (!match) {
    throw new Error("postbuild_svelte: data-build-id not found in dist/index.html");
  }
  const buildId = Number(match[1]);
  fs.writeFileSync(path.join(distDir, "build-id.json"), `${JSON.stringify({ buildId })}\n`);
}

function injectCsp() {
  const indexPath = path.join(distDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error("postbuild_svelte: dist/index.html not found");
  }
  const html = fs.readFileSync(indexPath, "utf8");
  emitBuildIdJson(html);
  fs.writeFileSync(indexPath, injectCspMeta(html));
}

stampServiceWorker();
injectCsp();
