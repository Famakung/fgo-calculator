#!/usr/bin/env node
/**
 * scripts/check_build_output.js
 *
 * Build-output gate for the Astro 5 -> 7 migration and every upgrade after it.
 * Asserts that `dist/` still contains the chunk layout the lazy tabs and the CE
 * Filter worker depend on, that the critical CSS and the build-refresh checker are
 * still emitted into <head> in the same order, that the sub-tab restore's display
 * rules still match across the shipped page and both hand-maintained stylesheet
 * copies, and that the page's visible text — including the whitespace between
 * adjacent inline elements — has not changed.
 *
 * Baseline: scripts/build_baseline.json, captured on astro 7.4.5.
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

const USAGE = `Usage: node scripts/check_build_output.js [--write] [--baseline <path>] [--dist-dir <path>] [--help]
Compare dist/ against scripts/build_baseline.json; --write re-captures the measurements.
The report goes to stderr; stdout stays empty.`;

// Chunk layout. The seven names come from the codeSplitting groups in
// astro.config.mjs; the rest are split automatically and are what the first-visit
// tab imports and the Bond Gain CE worker resolve to.
const REQUIRED_CHUNKS = [
  "constants-chunk",
  "ce-data-chunk",
  "data-chunk",
  "domain-chunk",
  "modal-a11y-chunk",
  "selectors-chunk",
  "tab-navigator-chunk",
  "ce-filter-chunk",
  "servant-info-lazy",
  "servant-info-detail-chunk",
  "event-shop-modal-chunk",
  "main-entry",
  "bond-lazy",
  "event-lazy",
  "event-shop-worker",
  "combo-worker",
  "index.astro_astro_type_script_index_0_lang",
  // The auto-split Thai bundle (i18n/th.js + the generated i18n/th-servants.js name overrides): it
  // is not in the codeSplitting groups, so it must be listed here or the floor/ceiling drift check
  // below never sees it — how a stale baseline hid 37 KB of Thai names for a week (2026-12-11).
  "th",
];

// Must appear inside <head>, in this order. Critical CSS first, then the inline
// scripts (the last one checks for a newer build and force-refreshes the page).
const REQUIRED_HEAD_MARKERS = ["<style>", "--bg:", "<script>", "fgo_reloaded_build"];

// The sub-tab restore hides Craft Essence Select from the first paint using CSS keyed on
// <html data-subtab>, so those rules must be present in the page that ships AND in
// `src/styles/*.css` (which BaseLayout inlines). `src/styles/global.css` used to be a third copy kept in step by hand and was
// deleted — it was loaded by nothing, and stylelint there was linting CSS that never shipped. The un-hide
// names `display: block` outright, which is why the whole set of panel-level display rules is
// pinned: a later rule giving .cefilter-subpanel a display of its own would silently fight it.
const SUBTAB_PANEL_DISPLAY_RULES = [
  [".cefilter-subpanel[hidden]", "none"],
  ['html[data-subtab="servant"] .cefilter-subpanel[data-subpanel="ce"]', "none"],
  ['html[data-subtab="servant"] .cefilter-subpanel[data-subpanel="servant"]', "block"],
];

// A chunk may fall to a quarter of its measured size before this fails, and may
// not exceed three times it. The ceiling is what catches content being swept into
// the wrong chunk: generated game data grows a few percent per event, so 3x is far
// outside honest growth but a tripled main-entry is exactly the predicted failure.
const MIN_BYTES_RATIO = 0.25;
const MAX_BYTES_RATIO = 3;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// "data-chunk.0JmB4njH.js" -> "data-chunk"; leaves an unhashed filename alone.
function chunkBase(file) {
  return file.replace(/[-.][A-Za-z0-9_-]{8}\.js$/, "");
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
// gate blind to the ~390 spaces Astro 7 removed on the 5 -> 7 jump.
function visibleTextLines(html) {
  const withoutCode = stripCodeAndComments(html);
  return withoutCode.replace(/<[^>]*>/g, "\n").split("\n");
}

// Selectors and values compared quote-free and space-collapsed: the copies differ in formatting
// (the inlined one is a single line) and a minifier would drop the quotes.
const flat = (s) => s.replace(/\s+/g, " ").replace(/["']/g, "").trim();
const panelEntry = (sel, display) => `${flat(sel)}=${flat(display)}`;

function styleBodies(html) {
  return (html.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || [])
    .map((s) => s.replace(/^<style[^>]*>/i, "").replace(/<\/style>$/i, ""))
    .join("\n");
}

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
  const chunkFiles = fs.readdirSync(path.join(distDir, "_astro")).filter((f) => f.endsWith(".js"));
  const chunks = {};
  for (const file of chunkFiles) {
    const base = chunkBase(file);
    chunks[base] = (chunks[base] || 0) + fs.statSync(path.join(distDir, "_astro", file)).size;
  }
  const headEnd = html.indexOf("</head>");
  const lines = visibleTextLines(html);
  return {
    astroVersion: JSON.parse(fs.readFileSync(path.join(root, "node_modules", "astro", "package.json"), "utf8")).version,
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

  const styleFiles = ["00-core.css", "01-bond.css", "02-ce-filter.css", "03-event-shop.css", "04-servant-info.css"].map((f) =>
    path.join(root, "src", "styles", f),
  );

  const expectedPanel = SUBTAB_PANEL_DISPLAY_RULES.map(([sel, display]) => panelEntry(sel, display)).sort();
  for (const [label, readCss] of [
    ["dist/index.html", () => styleBodies(pageHtml)],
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
        )}]. Keep the shipped page and src/styles/*.css in step, and give the un-hide rule the panel's real display value if its layout moved`,
      );
    }
  }

  const cssFiles = fs.readdirSync(path.join(distDir, "_astro")).filter((f) => f.endsWith(".css"));
  for (const tabCss of ["01-bond", "02-ce-filter", "03-event-shop", "04-servant-info", "05-modals"]) {
    if (!cssFiles.some((f) => f.startsWith(`${tabCss}.`) || f.startsWith(`${tabCss}-`))) {
      assertions.push(`missing lazy tab stylesheet in dist/_astro/: ${tabCss}`);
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

  const styleAttributes = styleAttributeHits(pageHtml);
  if (styleAttributes.length) {
    assertions.push(
      `inline style= attribute blocked by the CSP style-src in dist/index.html: ${styleAttributes[0].slice(0, 120)}`,
    );
  }

  function staticImportsOf(chunkName, distDir) {
    const file = fs.readdirSync(path.join(distDir, "_astro")).find((f) => chunkBase(f) === chunkName && f.endsWith(".js"));
    if (!file) return [];
    const src = fs.readFileSync(path.join(distDir, "_astro", file), "utf8");
    const deps = [];
    for (const match of src.matchAll(/\bimport(?:\s*[^"']*?\s*from\s*)?["']\.\/([^"']+\.js)["']/g)) {
      deps.push(chunkBase(match[1]));
    }
    return deps;
  }

  const FORBIDDEN_STATIC_IMPORTS = {
    "main-entry": ["selectors-chunk", "domain-chunk", "servant-info-detail-chunk", "ce-data-chunk"],
    "servant-info-lazy": ["servant-info-detail-chunk", "selectors-chunk", "domain-chunk", "ce-data-chunk"],
    "bond-lazy": ["selectors-chunk"],
    "ce-filter-chunk": ["selectors-chunk"],
    "event-lazy": ["selectors-chunk", "ce-data-chunk", "event-shop-modal-chunk"],
  };

  for (const [chunkName, forbidden] of Object.entries(FORBIDDEN_STATIC_IMPORTS)) {
    const deps = staticImportsOf(chunkName, distDir);
    for (const dep of forbidden) {
      if (deps.includes(dep)) {
        assertions.push(`${chunkName} must not statically import ${dep}`);
      }
    }
  }

  if (!fs.existsSync(path.join(distDir, "data", "manifest.json"))) {
    assertions.push("missing dist/data/manifest.json");
  }

  if (write && assertions.length === 0) {
    const baseline = {
      astroVersion: m.astroVersion,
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
  if (baseline.astroVersion !== m.astroVersion) {
    notes.push(`baseline captured on astro ${baseline.astroVersion}, running ${m.astroVersion}`);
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
      info(`SUCCESS: baseline written to ${path.relative(root, baselinePath)} on astro ${report.m.astroVersion}`);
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
