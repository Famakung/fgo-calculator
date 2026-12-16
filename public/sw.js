/* Versioned Service Worker for FGO Calculator (GitHub Pages subpath-safe) */
const SW_VERSION = "__FGO_SW_VERSION__";
const MEDIA_VERSION = "__FGO_MEDIA_VERSION__";
const VERSION_TAG = SW_VERSION.startsWith("__") ? "dev-v1" : SW_VERSION;
const MEDIA_TAG = MEDIA_VERSION.startsWith("__") ? "dev-v1" : MEDIA_VERSION;
const APP_CACHE = `fgo-app-${VERSION_TAG}`;
const DATA_CACHE = `fgo-data-${VERSION_TAG}`;
const MEDIA_CACHE = `fgo-media-${MEDIA_TAG}`;
const SG_CACHE = `fgo-sg-${MEDIA_TAG}`;
const SG_MAX_ENTRIES = 50;
const CACHE_PREFIXES = ["fgo-static-", "fgo-app-", "fgo-data-", "fgo-media-", "fgo-sg-"];

const MEDIA_PREFIXES = ["icons/", "buff_icons/", "skill_icons/", "event_shop/", "servants/", "craft_essences/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .open(APP_CACHE)
        .then((cache) => cache.add(new Request(self.registration.scope, { cache: "reload" })))
        .catch(() => {}),
      self.skipWaiting(),
    ]),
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
                key !== APP_CACHE &&
                key !== DATA_CACHE &&
                key !== MEDIA_CACHE &&
                key !== SG_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function parseSameOriginRequest(requestUrl) {
  const scopePath = new URL(self.registration.scope).pathname;
  const url = new URL(requestUrl);
  if (url.origin !== self.location.origin) return null;
  if (!url.pathname.startsWith(scopePath)) return null;
  const relPath = url.pathname.slice(scopePath.length).replace(/^\/+/, "").replace(/\/{2,}/g, "/");
  return { url, relPath };
}

function isMediaAsset(relPath) {
  return MEDIA_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function isDataJson(relPath) {
  return (
    (relPath.startsWith("data/") || relPath.startsWith("servant_info/") || relPath.startsWith("servant_info_th/")) &&
    relPath.endsWith(".json")
  );
}

async function cacheFirst(request, cacheName, relPath = "", maxEntries = 0) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(request, response.clone()).catch(() => {});
      if (maxEntries > 0) {
        const keys = await cache.keys();
        if (keys.length > maxEntries) {
          await Promise.all(keys.slice(0, keys.length - maxEntries).map((k) => cache.delete(k)));
        }
      }
    } else if (response && response.status === 404 && relPath.startsWith("_app/immutable/")) {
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

const SWR_DEDUP_MS = 3000;
const _swrInflight = new Map();
const _swrLastFetched = new Map();

function staleWhileRevalidate(event, request, cacheName) {
  return caches.open(cacheName).then(async (cache) => {
    const url = request.url;
    const cached = await cache.match(request);
    const revalidate = () => {
      if (_swrInflight.has(url)) return _swrInflight.get(url);
      const p = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            _swrLastFetched.set(url, Date.now());
            /* Bound the dedup map: a long-lived SW must not grow one timestamp per URL forever. */
            if (_swrLastFetched.size > 128) {
              const now = Date.now();
              for (const [key, ts] of _swrLastFetched) {
                if (now - ts >= SWR_DEDUP_MS) _swrLastFetched.delete(key);
              }
            }
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => null)
        .finally(() => {
          _swrInflight.delete(url);
        });
      _swrInflight.set(url, p);
      return p;
    };

    if (cached) {
      if (!_swrInflight.has(url) && Date.now() - (_swrLastFetched.get(url) || 0) >= SWR_DEDUP_MS) {
        event.waitUntil(revalidate());
      }
      return cached;
    }

    const networkResponse = await revalidate();
    if (networkResponse) return networkResponse.clone();
    return new Response(JSON.stringify({ error: "Offline and not cached" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(APP_CACHE);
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

  const parsed = parseSameOriginRequest(request.url);
  if (parsed === null) return;
  const { url, relPath } = parsed;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  /* Absorb SvelteKit's unused unthrottled focus/visibility updated.check() after one fetch;
     app.html's checker sends cache: "no-store", which bypasses this handler at line 169. */
  if (relPath === "_app/version.json") {
    event.respondWith(cacheFirst(request, APP_CACHE, relPath));
    return;
  }

  if (relPath.startsWith("_app/immutable/")) {
    event.respondWith(cacheFirst(request, APP_CACHE, relPath));
    return;
  }

  if (relPath.startsWith("saint_graphs/")) {
    event.respondWith(cacheFirst(request, SG_CACHE, relPath, SG_MAX_ENTRIES));
    return;
  }

  if (isMediaAsset(relPath)) {
    event.respondWith(cacheFirst(request, MEDIA_CACHE, relPath));
    return;
  }

  if (isDataJson(relPath)) {
    /* Versioned data/servant_info JSONs are content-addressed by ?v=<manifestHash> and live inside
       the build-versioned DATA_CACHE (wiped on activate), so cacheFirst avoids redundant background
       re-fetches; changelog.json and unversioned dev JSONs stay on staleWhileRevalidate. */
    if (relPath !== "data/changelog.json" && Boolean(url.searchParams.get("v"))) {
      event.respondWith(cacheFirst(request, DATA_CACHE, relPath));
    } else {
      event.respondWith(staleWhileRevalidate(event, request, DATA_CACHE));
    }
  }
});
