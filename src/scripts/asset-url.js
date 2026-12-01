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
