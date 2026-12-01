import { ACTIVE_TAB_KEY, VALID_TABS } from "./constants.js";
import { ServantData } from "./data.js";
import { TabNavigator } from "./tab-navigator.js";
import { assetUrl } from "./asset-url.js";
import { prefetchTabStylesheet } from "./tab-styles.js";

function getSavedActiveTab() {
  try {
    const saved = localStorage.getItem(ACTIVE_TAB_KEY);
    if (VALID_TABS.includes(saved)) return saved;
  } catch (_e) {
    /* ignore */
  }
  return "servantinfo";
}

const initialActiveTab = getSavedActiveTab();

let _servantInfoPromise = null;
let _ceFilterPromise = null;
let _selectorsPromise = null;
let _bondPromise = null;
let _eventPromise = null;

const loadServantInfo = () =>
  (_servantInfoPromise ||= import("./servant-info-lazy.js").catch((e) => {
    _servantInfoPromise = null;
    throw e;
  }));
const loadCEFilter = () =>
  (_ceFilterPromise ||= import("./ce-filter-app.js").catch((e) => {
    _ceFilterPromise = null;
    throw e;
  }));
const loadSelectors = () =>
  (_selectorsPromise ||= import("./selectors.js").catch((e) => {
    _selectorsPromise = null;
    throw e;
  }));
const loadBond = () =>
  (_bondPromise ||= import("./bond-lazy.js").catch((e) => {
    _bondPromise = null;
    throw e;
  }));
const loadEvent = () =>
  (_eventPromise ||= import("./event-lazy.js").catch((e) => {
    _eventPromise = null;
    throw e;
  }));

let _staleRecovering = false;
function recoverFromStaleChunk() {
  if (_staleRecovering || typeof window === "undefined") return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  try {
    const last = Number(window.sessionStorage.getItem("fgo_chunk_reload_ts") || 0);
    if (Date.now() - last < 30000) return;
    window.sessionStorage.setItem("fgo_chunk_reload_ts", String(Date.now()));
  } catch (_e) {
    /* ignore */
  }
  _staleRecovering = true;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg?.waiting) {
          let reloaded = false;
          const doReload = () => {
            if (!reloaded) {
              reloaded = true;
              window.location.reload();
            }
          };
          navigator.serviceWorker.addEventListener("controllerchange", doReload, { once: true });
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
          setTimeout(doReload, 400);
        } else {
          window.location.reload();
        }
      })
      .catch(() => window.location.reload());
  } else {
    window.location.reload();
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    recoverFromStaleChunk();
  });
}

// Kick off active tab module fetch + lightweight servant index immediately so it overlaps with DOMContentLoaded
const indexReady = ServantData.loadIndex().catch((e) => console.warn("Failed to load servant index:", e));
if (initialActiveTab === "servantinfo") {
  loadServantInfo();
} else if (initialActiveTab === "bond") {
  ServantData.loadFullTraits().catch(() => {});
  ServantData.loadBondGrowth().catch(() => {});
  loadBond();
} else if (initialActiveTab === "event") {
  loadEvent();
} else {
  ServantData.loadFullTraits().catch(() => {});
  loadCEFilter();
  loadSelectors();
}

document.addEventListener("DOMContentLoaded", () => {
  // Determine active tab before initializing apps
  const activeTab = getSavedActiveTab();

  // CEFilterApp init — loaded on demand when cefilter is active or selected
  const initCEFilter = async () => {
    try {
      const [, , { CEFilterApp }, { CEFilterPicker, CEServantOverlap }] = await Promise.all([
        indexReady,
        ServantData.loadFullTraits(),
        loadCEFilter(),
        loadSelectors(),
      ]);
      CEFilterApp.init({
        openFilterPicker: () =>
          CEFilterPicker.open({
            onApply: (selectedCEs) => {
              CEFilterApp.state.selectedCEs = selectedCEs;
              CEFilterApp.state.currentPage = 1;
              CEFilterApp.render();
            },
            getSelectedCEs: () => CEFilterApp.state.selectedCEs,
            getCEMatches: () => CEFilterApp.computeAllCEMatches(),
            getCEMatchEntries: () => CEFilterApp._ceMatchEntriesIndex,
          }),
        initFilterPicker: () => CEFilterPicker.init(),
        initOverlap: () => CEServantOverlap.init(() => CEFilterApp.computeAllCEMatches()),
        openOverlap: (entry) => CEServantOverlap.open(entry),
      });
    } catch (e) {
      console.warn("Failed to load Bond Gain CE module:", e);
      recoverFromStaleChunk();
    }
  };

  // Lazy-load servant info tab
  const initServantInfo = async () => {
    try {
      const [, mod] = await Promise.all([indexReady, loadServantInfo()]);
      mod.initServantInfo();
    } catch (e) {
      console.warn("Failed to load Servant Info module:", e);
      recoverFromStaleChunk();
    }
  };

  // Lazy-load bond tab
  const initBond = async () => {
    try {
      const [, , , mod] = await Promise.all([
        indexReady,
        ServantData.loadFullTraits(),
        ServantData.loadBondGrowth(),
        loadBond(),
      ]);
      mod.initBond();
    } catch (e) {
      console.warn("Failed to load Bond Calculator module:", e);
      recoverFromStaleChunk();
    }
  };

  // Lazy-load event shop
  const initEvent = async () => {
    try {
      const mod = await loadEvent();
      await mod.initEvent();
    } catch (e) {
      console.warn("Failed to load Event Shop module:", e);
      recoverFromStaleChunk();
    }
  };

  TabNavigator.init(initCEFilter, initBond, initEvent, initServantInfo, {
    servantinfo: () => {
      prefetchTabStylesheet("servantinfo");
      loadServantInfo();
    },
    cefilter: () => {
      prefetchTabStylesheet("cefilter");
      loadCEFilter();
      loadSelectors();
    },
    bond: () => {
      prefetchTabStylesheet("bond");
      loadBond();
    },
    event: () => {
      prefetchTabStylesheet("event");
      loadEvent();
    },
  });

  // Eagerly init ONLY the active tab
  if (activeTab === "servantinfo") {
    initServantInfo();
  } else if (activeTab === "event") {
    initEvent();
  } else if (activeTab === "bond") {
    initBond();
  } else {
    initCEFilter();
  }

  /* Background scroll lock. All nine modals share `.servant-modal` and toggle `.open`, and a closed
     overlay is `display: none`, so these non-passive listeners never see a gesture while normal pages
     scroll — no cost to compositor scrolling — and once one is up, every gesture that does not land
     inside that modal's own scrolling list is swallowed here instead of moving the page behind it.
     The scrollbar keeps its track and the page keeps its position, unlike an `overflow: hidden` lock.
     `overscroll-behavior: contain` (BaseLayout) covers a list whose gesture reaches its end.
     shortcut: keyboard scrolling (PageDown, arrows) and dragging the page scrollbar still move the
     background; add a keydown guard here if the owner wants a hard lock. */
  const modalScrollAreas = ".servant-picker-grid, .cefilter-modal-body, .ceoverlap-scroll, #servantInfoModalBody";
  for (const modal of document.querySelectorAll(".servant-modal")) {
    const blockBackgroundScroll = (e) => {
      if (!modal.classList.contains("open")) return;
      if (e.target?.closest?.(modalScrollAreas)) return;
      e.preventDefault();
    };
    modal.addEventListener("wheel", blockBackgroundScroll, { passive: false });
    modal.addEventListener("touchmove", blockBackgroundScroll, { passive: false });
  }
});

if (typeof window !== "undefined" && !import.meta.env?.DEV && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(assetUrl("sw.js"), { scope: assetUrl("") }).catch((err) => {
      console.warn("Service worker registration failed:", err);
    });
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "FGO_STALE_CHUNK") {
        recoverFromStaleChunk();
      }
    });
  });
}
