/**
 * Windowed virtual grid for large picker modals (#servantPickerGrid, #cePickerGrid).
 * Falls back to full-list rendering in non-layout environments (e.g. Node unit tests).
 */
export function createVirtualGrid({
  container,
  itemHeight = 144,
  minColWidth = 130,
  gap = 8,
  overscanRows = 3,
  renderItem,
}) {
  let items = [];
  let renderedStart = -1;
  let renderedEnd = -1;
  let renderedCols = -1;
  let cachedCols = -1;
  const renderedNodes = new Map();
  let rafId = 0;
  let retryRafId = 0;
  let ro = null;
  let bound = false;

  const isBrowserLayout =
    typeof window !== "undefined" &&
    typeof ResizeObserver !== "undefined" &&
    typeof container?.getBoundingClientRect === "function";

  const makeSpacer = () => {
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    if (el.style) {
      el.style.gridColumn = "1 / -1";
      el.style.height = "0px";
      el.style.pointerEvents = "none";
    }
    return el;
  };

  const topSpacer = makeSpacer();
  const bottomSpacer = makeSpacer();

  const getColumns = () => {
    if (cachedCols >= 2) return cachedCols;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      try {
        const gtc = window.getComputedStyle(container).gridTemplateColumns;
        if (gtc && gtc !== "none") {
          const tracks = gtc.trim().split(/\s+/).filter(Boolean);
          if (tracks.length >= 2) {
            cachedCols = tracks.length;
            return cachedCols;
          }
        }
      } catch (_e) {
        /* ignore */
      }
    }
    const width = container.clientWidth || 0;
    if (width <= 0) return 2;
    const usable = Math.max(minColWidth, width - 16);
    cachedCols = Math.max(2, Math.floor((usable + gap) / (minColWidth + gap)));
    return cachedCols;
  };

  const cancelScheduled = () => {
    const caf = globalThis.cancelAnimationFrame;
    if (rafId && typeof caf === "function") {
      caf(rafId);
    }
    if (retryRafId && typeof caf === "function") {
      caf(retryRafId);
    }
    rafId = 0;
    retryRafId = 0;
  };

  const getNode = (i) => {
    let node = renderedNodes.get(i);
    if (!node) {
      node = renderItem(items[i], i, items.length);
      renderedNodes.set(i, node);
    }
    return node;
  };
  const pruneNodes = (start, end) => {
    for (const key of renderedNodes.keys()) {
      if (key < start || key >= end) renderedNodes.delete(key);
    }
  };

  const paintWindow = (force = false) => {
    if (!container) return;
    container.setAttribute?.("data-total-items", String(items.length));
    if (items.length === 0) {
      renderedStart = 0;
      renderedEnd = 0;
      renderedCols = -1;
      renderedNodes.clear();
      container.replaceChildren();
      return;
    }
    if (!isBrowserLayout) {
      if (!force && renderedStart === 0 && renderedEnd === items.length) return;
      renderedStart = 0;
      renderedEnd = items.length;
      renderedCols = -1;
      pruneNodes(0, items.length);
      const frag = document.createDocumentFragment();
      for (let i = 0; i < items.length; i++) frag.appendChild(getNode(i));
      container.replaceChildren(frag);
      return;
    }
    if (container.clientHeight === 0) {
      const limit = Math.min(items.length, 40);
      if (force || renderedStart !== 0 || renderedEnd !== limit) {
        renderedStart = 0;
        renderedEnd = limit;
        renderedCols = -1;
        pruneNodes(0, limit);
        const frag = document.createDocumentFragment();
        for (let i = 0; i < limit; i++) frag.appendChild(getNode(i));
        container.replaceChildren(frag);
      }
      if (!retryRafId && typeof requestAnimationFrame === "function") {
        retryRafId = requestAnimationFrame(() => {
          retryRafId = 0;
          if (container && container.clientHeight > 0) paintWindow(false);
        });
      }
      return;
    }

    const cols = getColumns();
    const rowStride = itemHeight + gap;
    const totalRows = Math.ceil(items.length / cols);
    const viewHeight = container.clientHeight || itemHeight * 3;
    const maxScrollTop = Math.max(0, totalRows * rowStride - viewHeight);
    const scrollTop = Math.max(0, Math.min(container.scrollTop || 0, maxScrollTop));
    const startRow = Math.max(0, Math.min(totalRows, Math.floor(scrollTop / rowStride) - overscanRows));
    const endRow = Math.min(totalRows, Math.ceil((scrollTop + viewHeight) / rowStride) + overscanRows);
    const startIdx = startRow * cols;
    const endIdx = Math.min(items.length, endRow * cols);

    if (
      !force &&
      startIdx === renderedStart &&
      endIdx === renderedEnd &&
      (cols === renderedCols || (startRow === 0 && endRow === totalRows))
    ) {
      renderedCols = cols;
      return;
    }
    const prevStart = renderedStart;
    const prevEnd = renderedEnd;
    renderedCols = cols;
    renderedStart = startIdx;
    renderedEnd = endIdx;

    const canPatchInPlace =
      !force &&
      typeof container.insertBefore === "function" &&
      typeof topSpacer.remove === "function" &&
      prevStart >= 0 &&
      prevEnd > prevStart &&
      prevStart < endIdx &&
      startIdx < prevEnd;

    if (canPatchInPlace) {
      for (const [key, node] of renderedNodes) {
        if (key < startIdx || key >= endIdx) {
          node.remove?.();
          renderedNodes.delete(key);
        }
      }
      if (startRow > 0) {
        if (topSpacer.style) topSpacer.style.height = `${Math.max(0, startRow * rowStride - gap)}px`;
        if (container.firstChild !== topSpacer) {
          container.insertBefore(topSpacer, container.firstChild || null);
        }
      } else {
        topSpacer.remove();
      }
      const firstKept = renderedNodes.get(Math.max(startIdx, prevStart)) || null;
      for (let i = startIdx; i < prevStart; i++) {
        container.insertBefore(getNode(i), firstKept);
      }
      if (endRow < totalRows) {
        if (bottomSpacer.style) bottomSpacer.style.height = `${Math.max(0, (totalRows - endRow) * rowStride - gap)}px`;
        if (container.lastChild !== bottomSpacer) {
          container.appendChild(bottomSpacer);
        }
        for (let i = prevEnd; i < endIdx; i++) {
          container.insertBefore(getNode(i), bottomSpacer);
        }
      } else {
        bottomSpacer.remove();
        for (let i = prevEnd; i < endIdx; i++) {
          container.appendChild(getNode(i));
        }
      }
      return;
    }

    pruneNodes(startIdx, endIdx);

    const frag = document.createDocumentFragment();
    if (startRow > 0) {
      if (topSpacer.style) topSpacer.style.height = `${Math.max(0, startRow * rowStride - gap)}px`;
      frag.appendChild(topSpacer);
    }
    for (let i = startIdx; i < endIdx; i++) {
      frag.appendChild(getNode(i));
    }
    if (endRow < totalRows) {
      if (bottomSpacer.style) bottomSpacer.style.height = `${Math.max(0, (totalRows - endRow) * rowStride - gap)}px`;
      frag.appendChild(bottomSpacer);
    }
    container.replaceChildren(frag);
  };

  const schedulePaint = () => {
    if (rafId) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        paintWindow(false);
      });
    } else {
      paintWindow(false);
    }
  };

  const ensureBound = () => {
    if (bound || !container) return;
    bound = true;
    container.addEventListener?.("scroll", schedulePaint, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        cachedCols = -1;
        if (!container || container.clientHeight === 0 || container.clientWidth === 0) {
          renderedStart = -1;
          renderedEnd = -1;
          renderedCols = -1;
          return;
        }
        paintWindow(false);
      });
      ro.observe(container);
    }
  };

  return {
    container,
    setItems(nextItems, { resetScroll = true } = {}) {
      items = Array.isArray(nextItems) ? nextItems : [];
      renderedStart = -1;
      renderedEnd = -1;
      renderedCols = -1;
      cachedCols = -1;
      renderedNodes.clear();
      if (resetScroll && container) container.scrollTop = 0;
      const caf = globalThis.cancelAnimationFrame;
      if (retryRafId && typeof caf === "function") {
        caf(retryRafId);
        retryRafId = 0;
      }
      ensureBound();
      paintWindow(true);
    },
    refresh() {
      cachedCols = -1;
      renderedNodes.clear();
      ensureBound();
      paintWindow(true);
    },
    resetScroll() {
      if (container) container.scrollTop = 0;
    },
    destroy() {
      cancelScheduled();
      container?.removeEventListener?.("scroll", schedulePaint);
      ro?.disconnect();
      ro = null;
      bound = false;
      renderedStart = -1;
      renderedEnd = -1;
      renderedCols = -1;
      cachedCols = -1;
      renderedNodes.clear();
      items = [];
      container?.replaceChildren?.();
    },
  };
}
