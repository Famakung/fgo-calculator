/**
 * Windowed virtual grid for large picker modals (#servantPickerGrid, #cePickerGrid).
 * Falls back to full-list rendering in non-layout environments (e.g. Node unit tests).
 */
export function createVirtualGrid({
  container,
  itemHeight = 144,
  minColWidth = 130,
  maxColWidth = 140,
  gap = 8,
  overscanRows = 3,
  renderItem,
}) {
  let items = [];
  let renderedStart = -1;
  let renderedEnd = -1;
  let rafId = 0;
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
    const width = container.clientWidth || 0;
    if (width <= 0) return 2;
    const usable = Math.max(minColWidth, width - 16);
    return Math.max(2, Math.floor((usable + gap) / (maxColWidth + gap)));
  };

  const paintWindow = (force = false) => {
    if (!container) return;
    if (!isBrowserLayout || container.clientHeight === 0) {
      const limit = isBrowserLayout ? Math.min(items.length, 40) : items.length;
      if (!force && renderedStart === 0 && renderedEnd === limit) return;
      renderedStart = 0;
      renderedEnd = limit;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < limit; i++) frag.appendChild(renderItem(items[i], i));
      container.replaceChildren(frag);
      return;
    }

    const cols = getColumns();
    const rowStride = itemHeight + gap;
    const totalRows = Math.ceil(items.length / cols);
    const scrollTop = container.scrollTop || 0;
    const viewHeight = container.clientHeight || itemHeight * 3;
    const startRow = Math.max(0, Math.floor(scrollTop / rowStride) - overscanRows);
    const endRow = Math.min(totalRows, Math.ceil((scrollTop + viewHeight) / rowStride) + overscanRows);
    const startIdx = startRow * cols;
    const endIdx = Math.min(items.length, endRow * cols);

    if (!force && startIdx === renderedStart && endIdx === renderedEnd) return;
    renderedStart = startIdx;
    renderedEnd = endIdx;

    topSpacer.style.height = `${startRow * rowStride}px`;
    bottomSpacer.style.height = `${Math.max(0, totalRows - endRow) * rowStride}px`;

    const frag = document.createDocumentFragment();
    frag.appendChild(topSpacer);
    for (let i = startIdx; i < endIdx; i++) {
      frag.appendChild(renderItem(items[i], i));
    }
    frag.appendChild(bottomSpacer);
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
      const ro = new ResizeObserver(() => paintWindow(true));
      ro.observe(container);
    }
  };

  return {
    setItems(nextItems) {
      items = Array.isArray(nextItems) ? nextItems : [];
      renderedStart = -1;
      renderedEnd = -1;
      ensureBound();
      paintWindow(true);
    },
    refresh() {
      paintWindow(true);
    },
    resetScroll() {
      if (container) container.scrollTop = 0;
    },
  };
}
