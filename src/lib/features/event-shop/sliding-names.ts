/**
 * Single-line continuous-loop names for the Event Shop tab (Svelte port).
 *
 * Ported from `src/scripts/event-shop-farm-names.js`. Three surfaces print a name too wide for its
 * box: the results "Quests to Play" cards, the Drop Rates per Run quest names (#farmGrid) and the
 * Shop Requirements tier-card item names (.material-name). A name occupies exactly ONE line. A name
 * wider than its box is measured after render with the single span at rest (scrollWidth −
 * clientWidth), then its text is rebuilt into a sliding track: the name twice — name + gap + name,
 * the duplicate aria-hidden so screen readers still read it once — inside a span the CSS moves
 * continuously left. --slide-duration scales with the name width so every name travels at the same
 * speed. Names that fit stay one static span with no track and no animation. `--slide-duration` is
 * set through the CSSOM (`el.style.setProperty`), never a template `style=` attribute.
 *
 * `observeEventPanelResize` re-measures on window resize and whenever #panel-event gains layout
 * (the tab hydrates while that panel is display:none, where a hidden name measures as fitting), and
 * returns a cleanup for the caller's `$effect`.
 */

const NAME_CLASS = "farm-quest-name";
const MATERIAL_NAME_CLASS = "material-name";
const NAME_TEXT_CLASS = "farm-quest-name-text";
const NAME_TRACK_CLASS = "farm-name-track";
const SLIDING_CLASS = "is-sliding";
const SLIDE_DURATION_PROPERTY = "--slide-duration";
const SLIDE_MIN_SECONDS = 2;
const SLIDE_SECONDS_PER_PIXEL = 0.05;
const RESLIDE_DEBOUNCE_MS = 100;
const SLIDING_NAME_SELECTOR = `.${NAME_CLASS}, .${MATERIAL_NAME_CLASS}`;

let pendingRaf: number | null = null;
const pendingRoots = new Set<ParentNode>();

function flushSlidingNames(names: HTMLElement[]): void {
  if (!names.length) return;
  for (const name of names) clearSlide(name);
  const overflowing: { name: HTMLElement; text: string; nameWidth: number }[] = [];
  for (const name of names) {
    const inner = name.querySelector<HTMLElement>(`.${NAME_TEXT_CLASS}`);
    if (!inner) continue;
    const nameWidth = name.scrollWidth;
    if (nameWidth - name.clientWidth > 0) {
      overflowing.push({ name, text: inner.textContent || "", nameWidth });
    }
  }
  for (const item of overflowing) {
    startLoop(item.name, item.text, item.nameWidth);
  }
}

export function refreshSlidingNames(root: ParentNode | null): void {
  const scope = root || (typeof document !== "undefined" ? document.getElementById("panel-event") || document : null);
  if (!scope) return;
  const names = [...scope.querySelectorAll<HTMLElement>(SLIDING_NAME_SELECTOR)];
  flushSlidingNames(names);
}

/* Coalesce multiple card refreshes in the same frame into one rAF read/write batch so four sibling
   grids never cause four interleaved forced layouts. Returns a cleanup that removes the root and
   cancels the rAF when no roots remain pending. */
export function scheduleSlidingNames(root: ParentNode | null): () => void {
  if (!root) return () => {};
  if (typeof requestAnimationFrame !== "function") {
    refreshSlidingNames(root);
    return () => {};
  }
  pendingRoots.add(root);
  if (pendingRaf === null) {
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null;
      const roots = [...pendingRoots];
      pendingRoots.clear();
      const unique = new Set<HTMLElement>();
      for (const scope of roots) {
        if (scope instanceof Node && !scope.isConnected) continue;
        for (const el of scope.querySelectorAll<HTMLElement>(SLIDING_NAME_SELECTOR)) {
          if (el.isConnected) unique.add(el);
        }
      }
      flushSlidingNames([...unique]);
    });
  }
  return () => {
    pendingRoots.delete(root);
    if (pendingRoots.size === 0 && pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
  };
}

/* Back to the single static span: unwrap the track's first copy (the updated name text lives
   there), drop the duplicate, strip the state class and the duration property. No-ops on static
   nodes so non-overflowing names never pay a DOM write or force layout invalidation. */
export function clearSlide(name: HTMLElement): void {
  if (!name.classList.contains(SLIDING_CLASS) && !name.querySelector(`.${NAME_TRACK_CLASS}`)) return;
  name.classList.remove(SLIDING_CLASS);
  name.style.removeProperty(SLIDE_DURATION_PROPERTY);
  const inner = name.querySelector<HTMLElement>(`.${NAME_TEXT_CLASS}`);
  if (inner) name.replaceChildren(inner);
}

export function slideSeconds(nameWidth: number): number {
  return Math.round((SLIDE_MIN_SECONDS + nameWidth * SLIDE_SECONDS_PER_PIXEL) * 10) / 10;
}

function buildNameText(text: string, hidden = false): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = NAME_TEXT_CLASS;
  if (hidden) span.setAttribute("aria-hidden", "true");
  span.textContent = text;
  return span;
}

function startLoop(name: HTMLElement, text: string, nameWidth: number): void {
  /* Reuse the Svelte-bound text span as the first copy: Svelte keeps updating that exact node on a
     locale/quest change, so moving it (never replacing it) keeps the live binding alive. */
  const bound = name.querySelector<HTMLElement>(`.${NAME_TEXT_CLASS}`);
  const track = document.createElement("span");
  track.className = NAME_TRACK_CLASS;
  track.append(bound ?? buildNameText(text), buildNameText(text, true));
  name.replaceChildren(track);
  name.classList.add(SLIDING_CLASS);
  name.style.setProperty(SLIDE_DURATION_PROPERTY, `${slideSeconds(nameWidth)}s`);
}

/* Re-measure on window resize and on any layout gain under #panel-event. Returns the cleanup the
   caller's `$effect` runs on unmount, so the observer, the listener and the debounce all go. */
export function observeEventPanelResize(panel: HTMLElement | null): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cancelRaf: (() => void) | null = null;
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      cancelRaf?.();
      cancelRaf = scheduleSlidingNames(panel || document.getElementById("panel-event") || document);
    }, RESLIDE_DEBOUNCE_MS);
  };
  const onResize = () => schedule();
  if (typeof window !== "undefined") window.addEventListener("resize", onResize);

  let observer: ResizeObserver | null = null;
  let lastWidth = -1;
  if (typeof ResizeObserver === "function" && panel) {
    observer = new ResizeObserver((entries) => {
      const width = Math.round(entries?.[0]?.contentRect?.width ?? panel.clientWidth ?? 0);
      if (width === lastWidth) return;
      lastWidth = width;
      if (width > 0) schedule();
    });
    observer.observe(panel);
  }

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    cancelRaf?.();
    cancelRaf = null;
    if (typeof window !== "undefined") window.removeEventListener("resize", onResize);
    observer?.disconnect();
  };
}
