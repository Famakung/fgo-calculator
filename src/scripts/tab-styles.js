const _loadedTabs = new Set();
const _loadingPromises = new Map();

function getTabCssUrl(tab) {
  if (typeof window === "undefined") return null;
  return window.__FGO_TAB_CSS__?.[tab] || null;
}

export function prefetchTabStylesheet(tab) {
  const url = getTabCssUrl(tab);
  if (!url || typeof document === "undefined") return;
  if (_loadedTabs.has(tab) || document.querySelector(`link[data-tab-css="${tab}"], link[data-tab-css-preload="${tab}"]`)) {
    return;
  }
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "style";
  link.href = url;
  link.setAttribute("data-tab-css-preload", tab);
  document.head.appendChild(link);
}

export function loadTabStylesheet(tab) {
  if (_loadedTabs.has(tab) || typeof document === "undefined") {
    return Promise.resolve();
  }
  const existing = document.querySelector(`link[data-tab-css="${tab}"]`);
  if (existing) {
    _loadedTabs.add(tab);
    return Promise.resolve();
  }
  const url = getTabCssUrl(tab);
  if (!url) {
    _loadedTabs.add(tab);
    return Promise.resolve();
  }
  if (_loadingPromises.has(tab)) {
    return _loadingPromises.get(tab);
  }
  const promise = new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    link.setAttribute("data-tab-css", tab);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (ok) _loadedTabs.add(tab);
      _loadingPromises.delete(tab);
      resolve();
    };
    link.addEventListener("load", () => finish(true), { once: true });
    link.addEventListener(
      "error",
      () => {
        link.remove();
        finish(false);
      },
      { once: true },
    );
    setTimeout(() => finish(true), 1500);
    document.head.appendChild(link);
  });
  _loadingPromises.set(tab, promise);
  return promise;
}
