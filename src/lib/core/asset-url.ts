/**
 * Public-asset URL helpers (zero DOM, zero Svelte).
 *
 * The deploy base is injected once by the app shell (`setBaseUrl` from `$app/paths`),
 * so the same code works under `/` and `/fgo-calculator/` and stays testable in Node.
 */
let _base = "/";

/** Normalize and set the deploy base (e.g. `/fgo-calculator`). */
export function setBaseUrl(base: string): void {
  const clean = String(base || "/");
  _base = clean.endsWith("/") ? clean : `${clean}/`;
}

export function getBaseUrl(): string {
  return _base;
}

/** Resolve a relative public asset path against the deploy base. */
export function assetUrl(relPath: string): string {
  const cleanRel = String(relPath || "").replace(/^\/+/, "");
  return `${_base}${cleanRel}`;
}

let _dataVersion = "";

/** Set the data manifest version used to bust stale JSON chunk caches. */
export function setDataVersion(version: string): void {
  _dataVersion = version || "";
}

/**
 * Like `assetUrl`, but tags the result with the data manifest version so a stale
 * Service Worker or HTTP cache cannot serve a JSON chunk from an earlier build.
 */
export function dataUrl(relPath: string): string {
  const url = assetUrl(relPath);
  if (!_dataVersion) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(_dataVersion)}`;
}
