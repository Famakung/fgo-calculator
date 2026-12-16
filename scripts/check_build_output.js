#!/usr/bin/env node
/**
 * scripts/check_build_output.js
 *
 * Build-output gate for the Svelte 5 / SvelteKit rewrite and every upgrade after it.
 * Asserts that `dist/` still contains the chunk layout the lazy tabs and the two web
 * workers depend on, that the CSP meta and the build-refresh checker are still emitted
 * into <head>, that the sub-tab restore's display rules still match across the shipped
 * CSS and `src/styles/*.css`, and that the page's visible text — including the
 * whitespace between adjacent inline elements — has not changed.
 *
 * Baseline: scripts/build_baseline.json, captured on the current Svelte/SvelteKit pair.
 *   node scripts/check_build_output.js          compare (exit 1 on any [ERROR])
 *   node scripts/check_build_output.js --write  re-capture the measurements
 *
 * `--write` refreshes measurements only (byte floors/ceilings, chunk list, text
 * signatures). It refuses to run when an assertion fails — a missing chunk or a
 * <head> marker out of order — because those are what a refresh must never absorb.
 * The assertions themselves are constants in this file, so they cannot be rewritten.
 *
 * shortcut: the text signature uses a crude tag/script regex rather than an HTML
 * parser — upgrade to one if the signature ever reports a change the browser does
 * not show.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { EX_ERROR, EX_OK, parseCliArgs, wantsHelp } from "./cli_utils.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIST_DIR = path.join(root, "dist");
const DEFAULT_BASELINE_PATH = path.join(root, "scripts", "build_baseline.json");
const IMMUTABLE_REL = path.join("_app", "immutable");

const USAGE = `Usage: node scripts/check_build_output.js [--write] [--baseline <path>] [--dist-dir <path>] [--help]
Compare dist/ against scripts/build_baseline.json; --write re-captures the measurements.
The report goes to stderr; stdout stays empty.`;

// Chunk layout under dist/_app/immutable. Named files keep a stable key after the content
// hash is stripped: the entry/route chunks every visit loads, the merged layout+tab
// stylesheet, the two workers, and the auto-split Thai locale. Shared chunks
// under chunks/ have no name to keep, so their key is their bare content hash.
const REQUIRED_CHUNKS = [
  "entry/start",
  "entry/app",
  "nodes/0",
  "nodes/1",
  "nodes/2",
  "assets/2",
  "workers/combo-worker",
  "workers/event-shop-worker",
  // The dynamic Thai locale import. Vite content-hashes it, so it is measured by content
  // (any chunk carrying Thai script) and pinned under this synthetic key — a stale
  // baseline hid 37 KB of Thai names for a week once (2026-12-11).
  "locale/th",
];

// Must appear inside <head>, in this order: the charset meta, the CSP meta that postbuild
// injects, then the inline build-refresh script whose reload flag is the last marker.
const REQUIRED_HEAD_MARKERS = ['<meta charset="UTF-8"', "Content-Security-Policy", "fgo_reloaded_build"];

// The sub-tab restore hides Craft Essence Select from the first paint using CSS keyed on
// <html data-subtab>, so those rules must be present in the shipped stylesheet AND in
// `src/styles/*.css`. `src/styles/global.css` used to be a third copy kept in step by hand
// and was deleted — it was loaded by nothing, and stylelint there was linting CSS that never
// shipped. The un-hide names `display: block` outright, which is why the whole set of
// panel-level display rules is pinned: a later rule giving .cefilter-subpanel a display of
// its own would silently fight it.
const SUBTAB_PANEL_DISPLAY_RULES = [
  [".cefilter-subpanel[hidden]", "none"],
  ['html[data-subtab="servant"] .cefilter-subpanel[data-subpanel="ce"]', "none"],
  ['html[data-subtab="servant"] .cefilter-subpanel[data-subpanel="servant"]', "block"],
];

// A chunk may fall to a quarter of its measured size before this fails, and may
// not exceed three times it. The ceiling is what catches content being swept into
// the wrong chunk: generated game data grows a few percent per event, so 3x is far
// outside honest growth but a tripled eager chunk is exactly the predicted failure.
const MIN_BYTES_RATIO = 0.25;
const MAX_BYTES_RATIO = 3;

// The Thai locale bundle is the asset that carries by far the most Thai script.
const THAI_SCRIPT_RE_G = /[\u0E00-\u0E7F]/g;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function packageVersion(name) {
  return JSON.parse(fs.readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version;
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(?:js|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

// "workers/combo-worker-B4Rtf4fC.js" -> "workers/combo-worker"; "assets/2.BfOXtSXB.css" -> "assets/2".
// Vite names entry/node/asset/worker files "<name>.<hash>.<ext>" (workers use "-<hash>"), so the
// hash is stripped only where a name precedes it. A chunk under chunks/ is a bare content hash with
// no name to keep, so its key IS the hash — deterministic for identical content, and a changed chunk
// only adds a "new chunks"/"gone from baseline" note, never a floor/ceiling error.
function chunkBase(rel) {
  const named = rel.startsWith("chunks/") ? rel : rel.replace(/[-.][A-Za-z0-9_-]{8}(\.(?:js|css))$/, "$1");
  return named.replace(/\.(?:js|css)$/, "");
}

// Drop comments and script/style bodies in a loop: one pass can reassemble the
// sequence it just removed (`<<script>script>` -> `<script>`, `<!--<!---->` -> `<!--`),
// so repeat until the text stops changing. Closing tags exclude a plain `\s*` so
// `</script foo="bar">` is removed too.
const CODE_AND_COMMENTS_RE =
  /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>|<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi;

function stripCodeAndComments(html) {
  let s = html;
  let prev;
  do {
    prev = s;
    s = s.replace(CODE_AND_COMMENTS_RE, "");
  } while (s !== prev);
  return s;
}

// Visible text of the page: script/style/comment bodies removed, each tag replaced
// by a newline, so every surviving line is one text node with its original
// whitespace. A whitespace-only line IS the space between two adjacent inline
// elements, so the raw signature must keep it — trimming here is what made the
// gate blind to the ~390 spaces a previous major removed.
function visibleTextLines(html) {
  const withoutCode = stripCodeAndComments(html);
  return withoutCode.replace(/<[^>]*>/g, "\n").split("\n");
}

// Selectors and values compared quote-free and space-collapsed: the copies differ in formatting
// (the shipped one is minified) and a minifier drops the quotes.
const flat = (s) => s.replace(/\s+/g, " ").replace(/["']/g, "").trim();
const panelEntry = (sel, display) => `${flat(sel)}=${flat(display)}`;

// A rendered `style=` attribute is dead styling: the CSP style-src carries no
// 'unsafe-inline'/'unsafe-hashes', only 'self' plus hashed <style> bodies. CSSOM
// writes (el.style.prop, el.style.cssText) are not attributes and stay allowed.
// Strip comments and script/style bodies first, then match opening tags with a
// quote-aware pattern so a `>` inside an attribute value cannot truncate the tag;
// quoted values are blanked before the style= test so text inside an unrelated
// attribute (title="foo style=bar") is not read as an attribute.
export function styleAttributeHits(html) {
  const markup = stripCodeAndComments(html);
  const hits = [];
  for (const match of markup.matchAll(/<[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    if (/[\s/]style\s*=/i.test(match[0].replace(/=\s*(?:"[^"]*"|'[^']*')/g, '=""'))) hits.push(match[0]);
  }
  return hits;
}

// Every rule that sets `display` on a sub-panel itself (not on something inside it). A crude split
// on `}` is enough for these flat rules; the `@media … {` that survives the split is stripped.
function panelDisplayRules(css) {
  const found = [];
  for (const block of css.replace(/\/\*[\s\S]*?\*\//g, "").split("}")) {
    const brace = block.indexOf("{");
    if (brace < 0) continue;
    const display = (block.slice(brace + 1).match(/(?:^|[;{])\s*display\s*:\s*([^;]+)/i) || [])[1];
    if (!display) continue;
    for (const raw of block.slice(0, brace).split(",")) {
      const sel = flat(raw.replace(/^@[^{]*\{\s*/, ""));
      if (/(^|\s)\.cefilter-subpanel(\[[^\]]*\])?$/.test(sel)) found.push(`${sel}=${flat(display)}`);
    }
  }
  return found.sort();
}

export function measure(distDir = DEFAULT_DIST_DIR) {
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const immutableRoot = path.join(distDir, IMMUTABLE_REL);
  const chunks = {};
  let thBytes = 0;
  let thCount = 0;
  for (const file of walkFiles(immutableRoot)) {
    const rel = path.relative(immutableRoot, file).split(path.sep).join("/");
    const size = fs.statSync(file).size;
    const key = chunkBase(rel);
    chunks[key] = (chunks[key] || 0) + size;
    // The locale chunk is the one carrying by far the most Thai script; a handful of Thai
    // characters elsewhere (fallback prose) must not be mistaken for it.
    if (file.endsWith(".js")) {
      const th = (fs.readFileSync(file, "utf8").match(THAI_SCRIPT_RE_G) || []).length;
      if (th > thCount) {
        thCount = th;
        thBytes = size;
      }
    }
  }
  if (thBytes) chunks["locale/th"] = thBytes;
  const headEnd = html.indexOf("</head>");
  const lines = visibleTextLines(html);
  return {
    svelteVersion: packageVersion("svelte"),
    svelteKitVersion: packageVersion("@sveltejs/kit"),
    chunks: Object.keys(chunks).sort(),
    chunkBytes: chunks,
    head: headEnd < 0 ? html : html.slice(0, headEnd),
    rawTextSha: sha256(lines.join("\n")),
    normalisedTextSha: sha256(
      lines
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join(" ")
        .replace(/\s+/g, " "),
    ),
  };
}

/**
 * Compare dist/ against the baseline. Throws when dist/ is not built; returns the
 * findings instead of exiting, so the caller owns the report and the exit code.
 */
export function checkBuildOutput({
  distDir = DEFAULT_DIST_DIR,
  baselinePath = DEFAULT_BASELINE_PATH,
  write = false,
} = {}) {
  const assertions = [];
  const drift = [];
  const notes = [];

  if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error("dist/ not built — run npm run build");
  }

  const m = measure(distDir);
  const pageHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8");

  for (const name of REQUIRED_CHUNKS) {
    if (!m.chunks.includes(name)) assertions.push(`missing chunk: ${name}`);
  }

  for (let i = 1; i < REQUIRED_HEAD_MARKERS.length; i++) {
    const prev = m.head.indexOf(REQUIRED_HEAD_MARKERS[i - 1]);
    const cur = m.head.indexOf(REQUIRED_HEAD_MARKERS[i]);
    if (prev < 0 || cur < 0) {
      assertions.push(`head marker missing: ${REQUIRED_HEAD_MARKERS[prev < 0 ? i - 1 : i]}`);
    } else if (cur < prev) {
      assertions.push(`head marker out of order: ${REQUIRED_HEAD_MARKERS[i]} before ${REQUIRED_HEAD_MARKERS[i - 1]}`);
    }
  }

  const styleFiles = fs
    .readdirSync(path.join(root, "src", "styles"))
    .filter((f) => f.endsWith(".css"))
    .sort()
    .map((f) => path.join(root, "src", "styles", f));

  const shippedCssFiles = walkFiles(path.join(distDir, IMMUTABLE_REL)).filter((f) => f.endsWith(".css"));

  const expectedPanel = SUBTAB_PANEL_DISPLAY_RULES.map(([sel, display]) => panelEntry(sel, display)).sort();
  for (const [label, readCss] of [
    ["dist/_app/immutable/*.css", () => shippedCssFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n")],
    ["src/styles/*.css", () => styleFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n")],
  ]) {
    let css;
    try {
      css = readCss();
    } catch {
      assertions.push(`sub-tab restore: cannot read ${label}`);
      continue;
    }
    const saw = panelDisplayRules(css);
    if (saw.join("|") !== expectedPanel.join("|")) {
      assertions.push(
        `sub-tab restore display rules changed in ${label} — saw [${saw.join(" ")}], want [${expectedPanel.join(
          " ",
        )}]. Keep the shipped stylesheet and src/styles/*.css in step, and give the un-hide rule the panel's real display value if its layout moved`,
      );
    }
  }

  const distSwPath = path.join(distDir, "sw.js");
  if (!fs.existsSync(distSwPath)) {
    assertions.push("missing dist/sw.js");
  } else {
    const swSrc = fs.readFileSync(distSwPath, "utf8");
    if (swSrc.includes("__FGO_SW_VERSION__")) {
      assertions.push("dist/sw.js still contains unstamped __FGO_SW_VERSION__ placeholder");
    }
    if (swSrc.includes("__FGO_MEDIA_VERSION__")) {
      assertions.push("dist/sw.js still contains unstamped __FGO_MEDIA_VERSION__ placeholder");
    }
  }

  if (pageHtml.includes("unsafe-inline")) {
    assertions.push("dist/index.html CSP still allows unsafe-inline");
  }

  const styleAttributes = styleAttributeHits(pageHtml);
  if (styleAttributes.length) {
    assertions.push(
      `inline style= attribute blocked by the CSP style-src in dist/index.html: ${styleAttributes[0].slice(0, 120)}`,
    );
  }

  if (!fs.existsSync(path.join(distDir, "data", "manifest.json"))) {
    assertions.push("missing dist/data/manifest.json");
  }

  const versionJsonPath = path.join(distDir, "_app", "version.json");
  if (!fs.existsSync(versionJsonPath)) {
    assertions.push("missing dist/_app/version.json");
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
      const htmlMatch = pageHtml.match(/<html\b[^>]*\bdata-build-id=["']?([^"'\s>]+)["']?/i);
      const htmlBuildId = htmlMatch ? htmlMatch[1] : "";
      if (typeof parsed?.version !== "string" || !parsed.version || parsed.version !== htmlBuildId) {
        assertions.push(
          `dist/_app/version.json (${parsed?.version}) does not match dist/index.html data-build-id (${htmlBuildId})`,
        );
      }
    } catch {
      assertions.push("dist/_app/version.json is not valid JSON");
    }
  }

  if (write && assertions.length === 0) {
    const baseline = {
      svelteVersion: m.svelteVersion,
      svelteKitVersion: m.svelteKitVersion,
      chunks: m.chunks,
      chunkBytes: m.chunkBytes,
      chunkMinBytes: Object.fromEntries(
        Object.entries(m.chunkBytes).map(([name, bytes]) => [name, Math.floor(bytes * MIN_BYTES_RATIO)]),
      ),
      rawTextSha: m.rawTextSha,
      normalisedTextSha: m.normalisedTextSha,
    };
    fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + "\n");
    return { assertions, drift, notes, m, wrote: true, baseline };
  }

  if (!fs.existsSync(baselinePath)) {
    assertions.push("no baseline — run: node scripts/check_build_output.js --write");
  } else {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    if (baseline.svelteVersion !== m.svelteVersion || baseline.svelteKitVersion !== m.svelteKitVersion) {
      notes.push(
        `baseline captured on svelte ${baseline.svelteVersion} / sveltekit ${baseline.svelteKitVersion}, ` +
          `running svelte ${m.svelteVersion} / sveltekit ${m.svelteKitVersion}`,
      );
    }
    for (const name of REQUIRED_CHUNKS) {
      const bytes = m.chunkBytes[name];
      if (bytes === undefined) continue;
      const floor = baseline.chunkMinBytes[name];
      const base = baseline.chunkBytes ? baseline.chunkBytes[name] : undefined;
      if (floor !== undefined && bytes < floor) drift.push(`chunk shrank below floor: ${name} ${bytes} B < ${floor} B`);
      if (base !== undefined && bytes > base * MAX_BYTES_RATIO) {
        drift.push(
          `chunk grew past ceiling: ${name} ${bytes} B > ${Math.floor(base * MAX_BYTES_RATIO)} B (baseline ${base} B)`,
        );
      }
      notes.push(`${name} ${bytes} B (baseline ${base ?? "n/a"}, floor ${floor ?? "n/a"})`);
    }
    for (const key of ["rawTextSha", "normalisedTextSha"]) {
      if (baseline[key] !== m[key]) drift.push(`${key} differs from baseline`);
    }
    const extra = m.chunks.filter((name) => !baseline.chunks.includes(name));
    const gone = baseline.chunks.filter((name) => !m.chunks.includes(name));
    if (extra.length) notes.push(`new chunks: ${extra.join(", ")}`);
    if (gone.length) notes.push(`gone from baseline: ${gone.join(", ")}`);
  }

  return { assertions, drift, notes, m, wrote: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(EX_OK);
  }
  const { values } = parseCliArgs({
    argv,
    options: { write: { type: "boolean" }, baseline: { type: "string" }, "dist-dir": { type: "string" } },
    usage: USAGE,
  });
  const baselinePath = values.baseline ?? DEFAULT_BASELINE_PATH;
  const info = (msg) => process.stderr.write(`${msg}\n`);
  try {
    const report = checkBuildOutput({
      distDir: values["dist-dir"] ?? DEFAULT_DIST_DIR,
      baselinePath,
      write: Boolean(values.write),
    });
    if (report.wrote) {
      for (const [name, bytes] of Object.entries(report.m.chunkBytes)) {
        info(
          `  wrote ${name} ${bytes} B (floor ${report.baseline.chunkMinBytes[name]}, ceiling ${Math.floor(bytes * MAX_BYTES_RATIO)})`,
        );
      }
      info(
        `SUCCESS: baseline written to ${path.relative(root, baselinePath)} on svelte ${report.m.svelteVersion} / sveltekit ${report.m.svelteKitVersion}`,
      );
      process.exit(EX_OK);
    }
    for (const note of report.notes) info(`NOTE: ${note}`);
    const errors = report.assertions.concat(report.drift);
    if (errors.length) {
      info(`\nFAILED with ${errors.length} error(s):`);
      for (const e of errors) info(`  [ERROR] ${e}`);
      process.exit(EX_ERROR);
    }
    info("SUCCESS: build output matches baseline");
    process.exit(EX_OK);
  } catch (error) {
    info(`[ERROR] ${error.message}`);
    process.exit(EX_ERROR);
  }
}
