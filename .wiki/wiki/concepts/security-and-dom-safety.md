---
title: "Security and DOM Safety"
category: concept
sources:
  - raw/notes/2026-11-24-legacy-security.md
  - raw/notes/2026-11-24-legacy-claude-md.md
created: 2026-11-24
updated: 2026-11-24
tags: [security, trusted-types, dom-safety, xss-prevention, github-pages, content-security-policy, ci-supply-chain, path-traversal]
aliases: [DOM Safety, Trusted Types Policy, Zero External Resources]
confidence: high
volatility: cold
summary: "Establishes FGO Calculator's non-negotiable DOM construction rules, inline Trusted Types passthrough policy, and zero-external-resource posture. Explains how client-side enforcement compensates for GitHub Pages' lack of custom security headers, the production-only auto-hash meta CSP, and the versioned Service Worker with immediate `skipWaiting` activation."
updated: 2026-12-04
---

# Security and DOM Safety

> FGO Calculator enforces strict XSS prevention through safe DOM APIs, an inline Trusted Types policy in `<head>`, allowlisted storage sanitization, and total self-containment with zero external network assets at runtime.

## Strict DOM Construction (Zero `innerHTML`)

All JavaScript modules and inline scripts follow an absolute prohibition on string-to-HTML sinks:

- **Forbidden sinks**: Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, or `document.write`.
- **Required APIs**: Build every element via `document.createElement()` (wrapped by `DOMFactory.el()`), populate text strictly with `textContent`, and set attributes with `setAttribute()`.
- **Batched updates**: Construct heavy lists and grids inside an off-DOM `DocumentFragment` and commit with a single `replaceChildren(frag)` call to preserve both DOM safety and layout performance.
- **Form-field naming**: Every `input`, `select`, and `textarea` — static markup or `DOMFactory`-built — carries a stable, unique `id` or `name` so Chrome DevTools' "form field element should have an id or name attribute" audit and autofill heuristics stay clean; dynamic fields derive deterministic kebab-case names from their data (`eshop-item-${item.id}-req`, `farm-quest-empty-${currency.id}`, `bond-ce-search`).

## Inline Trusted Types Policy

Because Astro emits `<script type="module">` chunks that browsers trust by default, `src/layouts/BaseLayout.astro` runs a synchronous `<script is:inline>` in `<head>` before any module or deferred script executes:

```js
if (window.trustedTypes && trustedTypes.createPolicy) {
  trustedTypes.createPolicy("default", {
    createHTML: (s) => s,
    createScriptURL: (s) => s,
    createScript: (s) => s,
  });
}
```

The policy is a passthrough: each callback returns its input unchanged, so the policy itself blocks nothing, and GitHub Pages cannot emit a CSP, so no `require-trusted-types-for 'script'` directive is ever sent to make an unsanitized sink throw. DOM safety is enforced by the code itself — zero HTML sinks plus the ESLint/audit rules — not by this runtime policy.

## GitHub Pages Constraints and Service Worker Caching

GitHub Pages serves static files over HTTPS with HSTS (`strict-transport-security: max-age=31556952`) and HTTP-to-HTTPS 301 redirects, but **cannot emit custom HTTP response headers** (`Content-Security-Policy`, `X-Frame-Options`, `Permissions-Policy`, `Referrer-Policy`). Referrer hardening therefore ships in-page as `<meta name="referrer" content="no-referrer" />` in `BaseLayout.astro`'s `<head>`.

During the Astro migration, the legacy Service Worker (which previously injected security headers) was replaced by a same-origin caching worker:

- **Immediate activation**: `public/sw.js` calls `self.skipWaiting()` in `install` and `clients.claim()` in `activate`, so a newly deployed worker takes over without parking in `waiting`; `activate` prunes older same-prefix caches.
- **Versioned caches**: it splits `fgo-app-*` (HTML + `_astro/`), `fgo-data-*`, `fgo-media-*`, and `fgo-sg-*`; `main.js` registers it with `updateViaCache: "none"` so GitHub Pages' 10-minute `max-age=600` never pins `sw.js`.
- **Build refresh**: the inline `fgo_reloaded_build` checker fetches its own URL with `cache: "no-store"`, and on a strictly newer `data-build-id` drops `fgo-app-*`/`fgo-data-*` (keeping `fgo-media-*`/`fgo-sg-*`), `skipWaiting`s the SW, and reloads once behind a `sessionStorage` loop guard.

Without a CSP response header from the host, security rests on four pillars: self-contained same-origin resources, the in-page meta CSP below, zero-HTML-sink DOM construction (`DOMFactory` + `textContent` + `setAttribute`), and storage/input validation.

## Production-Only Meta Content-Security-Policy

GitHub Pages cannot send a CSP response header, so `npm run build` writes one into the page instead. `astro.config.mjs`'s `astro:build:done` hook calls `scripts/csp_meta.js` (`injectCspMeta`) on the finished `dist/index.html` after it injects the per-tab `<script>` preload, so every inline executable `<script>` and every inline `<style>` is hashed (`'sha256-<base64>'`) and a `'self'`-only policy is placed as `<meta http-equiv="Content-Security-Policy">` immediately after `<meta charset="UTF-8">` — before any script or style it governs.

- **Auto-hash, no nonces**: hashes are computed from the exact UTF-8 inner text; `src=` scripts and non-executable `type`s (`application/json`, `application/ld+json`) are skipped. Hashes are deduped and sorted, so equal input yields an equal policy and the two-build determinism gate stays green.
- **Fail closed**: the build throws when the charset meta is missing or zero inline scripts were found. The helper never emits `'unsafe-inline'`/`'unsafe-eval'`, and meta-ignored directives (`frame-ancestors`, `report-uri`, `report-to`, `sandbox`) are excluded.
- **Escaped inline-script interpolation**: the per-tab preload `<script>` in `astro.config.mjs` serializes its map with `jsonForInlineScript()` — `JSON.stringify` followed by `\uXXXX` escaping of `<`, `>`, `&`, U+2028 and U+2029 — so a serialized value holding `</script>` cannot break out of the tag (CodeQL `js/bad-code-sanitization`). Values holding none of those characters serialize byte-identically, so the inline-script hash does not move.
- **Closing tags accept attributes**: `scripts/csp_meta.js` pairs `</script\b[^>]*>` / `</style\b[^>]*>` instead of plain `\s*` forms, so `</script foo="bar">` still delimits the hashed body (CodeQL `js/bad-tag-filter`); the emitted hashes for well-formed output are unchanged.
- **Production only**: the hook does not run under `astro dev`, so `npm run dev` is unchanged and the dev page carries no CSP meta.
- **Verified live**: `tools/verify_render.js` collects `securitypolicyviolation` events for every document (via a page binding, so the mid-run reload does not lose them) and fails on any; the Save Skill/NP as Image (`modern-screenshot`) and Save/Copy Profile as Markdown flows were confirmed to raise none.

## Input Validation and Storage Sanitization

- **`localStorage` objects**: `Validator.validateStorageData()` filters loaded JSON against an explicit key allowlist and numeric coercion (`parseFloat`).
- **ID pick lists**: `CEFilterStore` (`fgo_ce_filter_data`) and similar pick arrays cannot use `validateStorageData` (which coerces values to floats); instead they pass `Validator.validatePicks()` (`/^\d{3,}$/`, deduplicated) followed by existence checks (`ServantData.getServant(id)` or `CEById.has(id)`).
- **Numeric bounds**: User-entered quantities, levels, AP caps, and teapot counts are clamped via `Validator.clamp()` against `Schema` min/max bounds.
- **Search inputs**: Filter and search queries are sliced/matched strictly as plain strings and never interpolated into HTML.

## Zero External Resources and Image Rules

- **Zero third-party origins**: Production bundles contain zero CDN scripts, external fonts, third-party images, or analytics. Automated verification confirms zero `https://` URLs inside any built JS chunk or generated `public/servant_info/*.json` payload.
- **Local `.webp` assets**: All servant portraits, Saint Graphs, skill icons, Craft Essences, event shop icons, and UI icons load from same-origin `.webp` files keyed by known game IDs (never raw user input), with `DOMFactory` `onerror` fallbacks. `public/favicon.svg` is the sole SVG asset.

## CI Supply Chain and Ingestion Guards

- **SHA-pinned Actions**: every `uses:` in `.github/workflows/deploy.yml` pins a full 40-char commit SHA with its tag kept as a `# v...` comment; `scripts/test_repro_action_versions.py` fails on any unpinned or unknown-major reference, and both `actions/checkout` steps set `persist-credentials: false`.
- **Pinned Python deps**: CI installs `Pillow==13.0.0` and `PyYAML==6.0.4` with `--only-binary=:all:`.
- **Remote-ID path containment**: `sync_atlas_data.py` and `fetch_bordered_ces.py` reject non-numeric ids and any resolved write path that escapes its target directory; `split_data_chunks.js` enforces the same for event ids. Image fetches pass `atlas_http.fetch_url(max_bytes=IMAGE_MAX_BYTES)` (32 MiB) and set `Image.MAX_IMAGE_PIXELS = 25_000_000`; bulk JSON keeps the 256 MiB default.

## Key Files & Tests

- `src/layouts/BaseLayout.astro` — inline Trusted Types `'default'` policy and the `fgo_reloaded_build` build-refresh checker
- `public/sw.js` — versioned caching Service Worker (immediate `skipWaiting` activation)
- `src/scripts/presentation.js` (`DOMFactory`), `src/scripts/domain.js` (`Validator`, `Schema`) — safe DOM creation and storage/bounds sanitization
- `tests/validate-picks.test.js`, `tests/shell-state-a11y.test.js`, `tests/csp-meta.test.js`, `tools/verify_render.js` — pick validation, a11y/state, auto-hash CSP hashing/injection, and zero-external-URL render + CSP-violation checks
- `scripts/csp_meta.js` (`injectCspMeta`) and the `astro:build:done` call in `astro.config.mjs` — production-only meta CSP generation

## See Also

- [[architecture-and-bundling|Architecture and Bundling]] ([Architecture and Bundling](../concepts/architecture-and-bundling.md)) — `<head>` script ordering and Astro static output layout
- [[code-style-and-conventions|Code Style and Conventions]] ([Code Style and Conventions](../references/code-style-and-conventions.md)) — `DOMFactory` helpers, `CEFilterStore`, and persistence patterns
- [[zero-commit-data-pipeline|Zero-Commit Data Pipeline]] ([Zero-Commit Data Pipeline](../concepts/zero-commit-data-pipeline.md)) — forbidden external URL stripping in `servant_info` payloads

## Sources

- [DOM Security and Trusted Types Policy](../../raw/notes/2026-11-24-legacy-security.md) — Trusted Types policy, GitHub Pages header limits, SW removal, and input validation
- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — DOM safety rules, head script checks, and external-URL prohibitions
