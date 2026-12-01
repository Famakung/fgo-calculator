const _loadedTabs = new Set();
const _loadingPromises = new Map();
const _activeTimers = new Set();
const _warmedTabs = new Set();

function getTabCssUrl(tab) {
  if (typeof window === "undefined") return null;
  return window.__FGO_TAB_CSS__?.[tab] || null;
}

function cleanupPreloadLink(tab) {
  if (typeof document === "undefined") return;
  document.querySelector?.(`link[data-tab-css-preload="${tab}"]`)?.remove?.();
}

export function _resetTabStylesForTest() {
  _loadedTabs.clear();
  _loadingPromises.clear();
  _warmedTabs.clear();
  for (const timer of _activeTimers) clearTimeout(timer);
  _activeTimers.clear();
}

export function isTabStylesheetLoaded(tab) {
  if (_loadedTabs.has(tab) || typeof document === "undefined") {
    return true;
  }
  if (!getTabCssUrl(tab)) {
    return true;
  }
  /** @type {HTMLLinkElement | null | undefined} */
  const existing = document.querySelector?.(`link[data-tab-css="${tab}"]`);
  return Boolean(existing?.sheet);
}

export function prefetchTabStylesheet(tab, { allowPreload = false } = {}) {
  const url = getTabCssUrl(tab);
  if (!url || typeof document === "undefined") return;
  if (
    isTabStylesheetLoaded(tab) ||
    document.querySelector?.(`link[data-tab-css="${tab}"], link[data-tab-css-preload="${tab}"]`)
  ) {
    return;
  }
  const link = document.createElement("link");
  const supportsPrefetch = typeof link.relList?.supports === "function" ? link.relList.supports("prefetch") : true;
  if (!supportsPrefetch) {
    if (allowPreload && typeof fetch === "function" && !_warmedTabs.has(tab)) {
      _warmedTabs.add(tab);
      fetch(url, { mode: "no-cors", credentials: "same-origin" })
        .then((res) => {
          if (!res?.ok) {
            _warmedTabs.delete(tab);
            return;
          }
          return res.text?.();
        })
        .catch(() => {
          _warmedTabs.delete(tab);
        });
    }
    return;
  }
  link.rel = "prefetch";
  link.as = "style";
  link.href = url;
  link.setAttribute("data-tab-css-preload", tab);
  link.addEventListener(
    "error",
    () => {
      link.remove?.();
    },
    { once: true },
  );
  document.head.appendChild(link);
}

function attachLinkLifecycle(tab, link, appendToHead) {
  if (_loadingPromises.has(tab)) {
    return _loadingPromises.get(tab);
  }
  let settledSync = false;
  const promise = new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      settledSync = true;
      clearTimeout(timer);
      _activeTimers.delete(timer);
      if (ok) {
        _loadedTabs.add(tab);
        cleanupPreloadLink(tab);
      }
      _loadingPromises.delete(tab);
      resolve();
    };
    const timer = setTimeout(() => {
      link.setAttribute?.("data-tab-css-stalled", "1");
      finish(false);
    }, 1500);
    _activeTimers.add(timer);
    link.addEventListener(
      "load",
      () => {
        if (link.isConnected === false || link.getAttribute?.("data-tab-css-detached") === "1") {
          finish(false);
          return;
        }
        link.removeAttribute?.("data-tab-css-stalled");
        _loadedTabs.add(tab);
        cleanupPreloadLink(tab);
        finish(true);
      },
      { once: true },
    );
    link.addEventListener(
      "error",
      () => {
        if (link.getAttribute?.("data-tab-css-detached") === "1") {
          finish(false);
          return;
        }
        link.remove?.();
        finish(false);
      },
      { once: true },
    );
    if (appendToHead) {
      document.head.appendChild(link);
    }
  });
  if (!settledSync) {
    _loadingPromises.set(tab, promise);
  }
  return promise;
}

export function loadTabStylesheet(tab) {
  if (_loadedTabs.has(tab) || typeof document === "undefined") {
    return Promise.resolve();
  }
  if (_loadingPromises.has(tab)) {
    return _loadingPromises.get(tab);
  }
  /** @type {HTMLLinkElement | null | undefined} */
  const existing = document.querySelector?.(`link[data-tab-css="${tab}"]`);
  if (existing) {
    if (existing.sheet) {
      _loadedTabs.add(tab);
      cleanupPreloadLink(tab);
      return Promise.resolve();
    }
    if (
      existing.getAttribute?.("data-tab-css-stalled") !== "1" &&
      existing.getAttribute?.("data-tab-css-loaded") !== "1"
    ) {
      return attachLinkLifecycle(tab, existing, false);
    }
    existing.setAttribute?.("data-tab-css-detached", "1");
    existing.remove?.();
  }
  const url = getTabCssUrl(tab);
  if (!url) {
    _loadedTabs.add(tab);
    return Promise.resolve();
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  link.setAttribute("data-tab-css", tab);
  return attachLinkLifecycle(tab, link, true);
}
