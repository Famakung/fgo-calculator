/* Versioned Service Worker for FGO Calculator (GitHub Pages subpath-safe) */
const SW_VERSION = "__FGO_SW_VERSION__";
const VERSION_TAG = SW_VERSION.startsWith("__") ? "dev-v1" : SW_VERSION;
const STATIC_CACHE = `fgo-static-${VERSION_TAG}`;
const DATA_CACHE = `fgo-data-${VERSION_TAG}`;
const CACHE_PREFIXES = ["fgo-static-", "fgo-data-"];

const STATIC_PREFIXES = [
  "_astro/",
  "icons/",
  "buff_icons/",
  "skill_icons/",
  "event_shop/",
  "servants/",
  "craft_essences/",
  "saint_graphs/",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.add(new Request(self.registration.scope, { cache: "reload" })))
      .catch(() => {}),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
                key !== STATIC_CACHE &&
                key !== DATA_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function getRelativePath(requestUrl) {
  const scopePath = new URL(self.registration.scope).pathname;
  const url = new URL(requestUrl);
  if (url.origin !== self.location.origin) return null;
  if (!url.pathname.startsWith(scopePath)) return null;
  return url.pathname.slice(scopePath.length).replace(/^\/+/, "");
}

function isStaticAsset(relPath) {
  return STATIC_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function isDataJson(relPath) {
  return (relPath.startsWith("data/") || relPath.startsWith("servant_info/")) && relPath.endsWith(".json");
}

async function cacheFirst(request, cacheName, relPath = "") {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    } else if (response && response.status === 404 && relPath.startsWith("_astro/")) {
      self.clients
        .matchAll({ type: "window" })
        .then((clients) => clients.forEach((c) => c.postMessage({ type: "FGO_STALE_CHUNK", url: request.url })))
        .catch(() => {});
    }
    return response;
  } catch {
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

function staleWhileRevalidate(event, request, cacheName) {
  return caches.open(cacheName).then(async (cache) => {
    const cached = await cache.match(request);
    const networkPromise = fetch(request)
      .then((response) => {
        if (response && response.ok) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(networkPromise);
      return cached;
    }

    const networkResponse = await networkPromise;
    if (networkResponse) return networkResponse;
    return new Response(JSON.stringify({ error: "Offline and not cached" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === "basic") {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    const scopeRoot = await cache.match(self.registration.scope);
    if (scopeRoot) return scopeRoot;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.cache === "no-store") return;

  const relPath = getRelativePath(request.url);
  if (relPath === null) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (isStaticAsset(relPath)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE, relPath));
    return;
  }

  if (isDataJson(relPath)) {
    event.respondWith(staleWhileRevalidate(event, request, DATA_CACHE));
  }
});
