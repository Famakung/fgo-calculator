<script lang="ts" generics="T">
  import type { Snippet } from "svelte";

  const {
    items,
    id = undefined,
    className = "servant-picker-grid",
    role = undefined,
    ariaLabelledby = undefined,
    itemHeight = 144,
    minColWidth = 130,
    gap = 8,
    overscanRows = 3,
    keyOf,
    children,
  }: {
    items: T[];
    id?: string;
    className?: string;
    role?: string;
    ariaLabelledby?: string;
    itemHeight?: number;
    minColWidth?: number;
    gap?: number;
    overscanRows?: number;
    keyOf: (item: T, index: number) => string | number;
    children: Snippet<[T, number]>;
  } = $props();

  /* Cap the initial pre-measure render in real browsers so opening a 475-item picker never mounts
     ~3,000 DOM nodes on frame 1 only to immediately tear down ~90% once ResizeObserver measures. */
  const INITIAL_BROWSER_SLICE = 36;
  const HAS_RESIZE_OBSERVER = typeof ResizeObserver === "function";

  let containerEl = $state<HTMLDivElement | null>(null);
  let topEl = $state<HTMLDivElement | null>(null);
  let bottomEl = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let viewportH = $state(0);
  let width = $state(0);
  /* Off until the effect measures a live layout box; SSR / non-RO environments render all items. */
  let canWindow = $state(false);

  const rowStride = $derived(itemHeight + gap);
  const cols = $derived(Math.max(1, Math.floor((width + gap) / (minColWidth + gap))));
  const rowCount = $derived(Math.ceil(items.length / cols));
  const windowed = $derived(canWindow && width > 0 && viewportH > 0);
  const firstRow = $derived(windowed ? Math.max(0, Math.floor(scrollTop / rowStride) - overscanRows) : 0);
  const lastRow = $derived(
    windowed ? Math.min(rowCount, Math.ceil((scrollTop + viewportH) / rowStride) + overscanRows) : rowCount,
  );
  const startIdx = $derived(windowed ? firstRow * cols : 0);
  const endIdx = $derived(
    windowed
      ? Math.min(items.length, lastRow * cols)
      : HAS_RESIZE_OBSERVER
        ? Math.min(items.length, INITIAL_BROWSER_SLICE)
        : items.length,
  );
  const visible = $derived(items.slice(startIdx, endIdx));
  const topHeight = $derived(windowed ? firstRow * rowStride : 0);
  const bottomHeight = $derived(windowed ? Math.max(0, (rowCount - lastRow) * rowStride) : 0);

  function handleScroll() {
    if (!containerEl) return;
    const nextTop = containerEl.scrollTop;
    if (nextTop === scrollTop) return;
    if (windowed) {
      const prevStart = Math.floor(scrollTop / rowStride);
      const nextStart = Math.floor(nextTop / rowStride);
      const prevEnd = Math.ceil((scrollTop + viewportH) / rowStride);
      const nextEnd = Math.ceil((nextTop + viewportH) / rowStride);
      if (prevStart === nextStart && prevEnd === nextEnd && nextTop !== 0) return;
    }
    scrollTop = nextTop;
  }

  /* A new result set starts at the top: a search or filter while scrolled down must not leave the
     window looking at empty space below the new, shorter list. */
  let lastItems: T[] | null = null;
  $effect(() => {
    const current = items;
    if (lastItems !== null && current !== lastItems) {
      if (containerEl) containerEl.scrollTop = 0;
      scrollTop = 0;
    }
    lastItems = current;
  });

  $effect(() => {
    const el = containerEl;
    if (!el || !HAS_RESIZE_OBSERVER) return;
    width = el.clientWidth;
    viewportH = el.clientHeight;
    canWindow = true;
    const ro = new ResizeObserver((entries) => {
      const rect = entries?.[0]?.contentRect;
      const nextW = rect ? Math.round(rect.width) : el.clientWidth;
      const nextH = rect ? Math.round(rect.height) : el.clientHeight;
      if (nextW !== width) width = nextW;
      if (nextH !== viewportH) viewportH = nextH;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      canWindow = false;
    };
  });

  /* Spacer geometry is set through CSSOM, never a `style="…"` attribute, so `style-src-attr` stays
     limited to the SvelteKit announcer hash. */
  $effect(() => {
    for (const spacer of [topEl, bottomEl]) {
      if (!spacer) continue;
      spacer.style.gridColumn = "1 / -1";
      spacer.style.pointerEvents = "none";
    }
  });
  $effect(() => {
    if (topEl) topEl.style.height = `${topHeight}px`;
    if (bottomEl) bottomEl.style.height = `${bottomHeight}px`;
  });
</script>

<div class={className} {id} {role} aria-labelledby={ariaLabelledby} bind:this={containerEl} onscroll={handleScroll}>
  <div class="vg-spacer" bind:this={topEl} aria-hidden="true"></div>
  {#each visible as item, i (keyOf(item, startIdx + i))}
    {@render children(item, startIdx + i)}
  {/each}
  <div class="vg-spacer" bind:this={bottomEl} aria-hidden="true"></div>
</div>
