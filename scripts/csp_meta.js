/**
 * scripts/csp_meta.js
 *
 * Production-only Content-Security-Policy for a host that cannot send headers
 * (GitHub Pages). `scripts/postbuild_svelte.js` calls `injectCspMeta()` on the
 * finished `dist/index.html`; the function hashes every inline executable
 * `<script>` and every inline `<style>` and writes the matching `'sha256-…'`
 * sources into a `<meta http-equiv="Content-Security-Policy">` placed immediately
 * after `<meta charset="UTF-8">`, so it precedes every script and style in the page.
 *
 * The policy is fail-closed: no charset meta or no inline script hash aborts the
 * build. It is never emitted by `vite dev` (postbuild does not run there).
 */

import crypto from "node:crypto";

// Content is script only when its type is absent or a JavaScript MIME. Anything
// else (application/json, application/ld+json, …) is data, not code, and is not hashed.
const EXECUTABLE_SCRIPT_TYPES = new Set([
  "",
  "module",
  "text/javascript",
  "application/javascript",
  "text/ecmascript",
  "application/ecmascript",
  "text/jscript",
  "text/livescript",
  "application/x-javascript",
]);

// SvelteKit's root component renders its route announcer with this exact inline
// `style` attribute. A style-attribute hash applies only under `'unsafe-hashes'`,
// so the policy permits exactly this one attribute value and no other. Style
// attributes cannot execute script, and any `url()` they contain is still bound
// by `default-src`/`img-src`/`font-src`.
export const SVELTEKIT_ANNOUNCER_STYLE =
  "position: absolute; left: 0; top: 0; clip: rect(0 0 0 0); clip-path: inset(50%); overflow: hidden; white-space: nowrap; width: 1px; height: 1px";

// Closing tags exclude a plain `\s*`: `</script foo="bar">` / `</style >` must match too.
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;
const STYLE_RE = /<style\b[^>]*>([\s\S]*?)<\/style\b[^>]*>/gi;
const CHARSET_META_RE = /<meta\s+charset\s*=\s*["']?utf-8["']?\s*\/?>/i;
const CSP_META_RE = /<meta\s+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/i;

function sha256Base64(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("base64");
}

function attrValue(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']?([^"'\\s>]+)`, "i"));
  return m ? m[1] : null;
}

/** Collect `'sha256-<base64>'` for every inline executable script whose text is `inner`. */
export function collectScriptHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1];
    if (/(?:^|\s)src\s*=/i.test(attrs)) continue;
    const type = attrValue(attrs, "type");
    if (type !== null && !EXECUTABLE_SCRIPT_TYPES.has(type.trim().toLowerCase())) continue;
    hashes.add(`sha256-${sha256Base64(m[2])}`);
  }
  return hashes;
}

/** Collect `'sha256-<base64>'` for every inline `<style>` element's text. */
export function collectStyleHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(STYLE_RE)) {
    hashes.add(`sha256-${sha256Base64(m[1])}`);
  }
  return hashes;
}

/** Build the policy string. Hashes are sorted so equal input gives an equal policy. */
export function buildCspPolicy(scriptHashes, styleHashes) {
  const quoted = (list) =>
    [...list]
      .sort()
      .map((h) => `'${h}'`)
      .join(" ");
  const scriptSrc = `script-src 'self'${scriptHashes.size ? ` ${quoted(scriptHashes)}` : ""}`;
  const styleSrc = `style-src 'self'${styleHashes.size ? ` ${quoted(styleHashes)}` : ""}`;
  const styleSrcAttr = `style-src-attr 'unsafe-hashes' 'sha256-${sha256Base64(SVELTEKIT_ANNOUNCER_STYLE)}'`;
  return [
    "default-src 'self'",
    scriptSrc,
    styleSrc,
    styleSrcAttr,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * Return `html` with the auto-hash CSP `<meta>` immediately after the charset
 * meta, replacing any CSP meta already present. Throws when the charset meta is
 * missing or no inline script was found.
 */
export function injectCspMeta(html) {
  const scriptHashes = collectScriptHashes(html);
  const styleHashes = collectStyleHashes(html);
  if (scriptHashes.size === 0) {
    throw new Error(
      "csp_meta: found 0 inline <script> hashes — refusing to emit a CSP with no executable inline script",
    );
  }

  const cleaned = html.replace(CSP_META_RE, "");
  const charset = cleaned.match(CHARSET_META_RE);
  if (!charset) {
    throw new Error('csp_meta: <meta charset="UTF-8"> not found — cannot place the CSP meta');
  }

  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCspPolicy(scriptHashes, styleHashes)}">`;
  const at = charset.index + charset[0].length;
  return cleaned.slice(0, at) + meta + cleaned.slice(at);
}
