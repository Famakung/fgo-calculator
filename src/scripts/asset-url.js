/**
 * Resolves a relative public asset path against Astro's BASE_URL so fetches and
 * Service Worker registrations work identically under `/` and `/fgo-calculator/`.
 *
 * @param {string} relPath
 * @returns {string}
 */
export function assetUrl(relPath) {
  const base = (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.BASE_URL) || "./";
  const cleanBase = base.endsWith("/") ? base : `${base}/`;
  const cleanRel = String(relPath || "").replace(/^\/+/, "");
  return `${cleanBase}${cleanRel}`;
}

/**
 * Like assetUrl, but tags the result with the data manifest version so a stale
 * Service Worker or HTTP cache cannot serve a JSON chunk from an earlier build.
 *
 * @param {string} relPath
 * @returns {string}
 */
export function dataUrl(relPath) {
  const version = typeof document !== "undefined" ? document.documentElement?.dataset?.dataVersion : "";
  const url = assetUrl(relPath);
  if (!version) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}`;
}
