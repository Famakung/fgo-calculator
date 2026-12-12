import { ACTIVE_TAB_KEY, VALID_TABS } from "./constants.js";
import { applyI18n, onLanguageChange, readSavedLanguage, switchLanguage } from "./i18n.js";
import { ServantData } from "./data.js";
import { TabNavigator } from "./tab-navigator.js";
import { assetUrl } from "./asset-url.js";
import { prefetchTabStylesheet } from "./tab-styles.js";
import { bindModalScrollLock } from "./selectors/modal-a11y.js";

const CHANGELOG_SEEN_KEY = "fgo_changelog_seen";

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
  window.__fgoApplyI18n = applyI18n;
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    recoverFromStaleChunk();
  });
}

// Keep servant names/labels in step with the locale. Registered before the initial
// switchLanguage() below so the first load corrects data the index already fetched.
onLanguageChange(() => ServantData.refreshLocale());

// Start the saved non-EN locale as early as possible: the <head> bootstrap has already
// cloaked the translated nodes, and the active tab waits on this promise so its first
// paint (servant names, filter labels) is localized too. EN keeps the default path.
const initialLangReady =
  readSavedLanguage() === "th"
    ? switchLanguage("th").catch((e) => console.warn("Failed to load Thai locale:", e))
    : null;

// Kick off active tab module fetch + lightweight servant index immediately so it overlaps with DOMContentLoaded
let _indexPromise = null;
const ensureIndex = () =>
  (_indexPromise ||= ServantData.loadIndex().catch((e) => {
    _indexPromise = null;
    console.warn("Failed to load servant index:", e);
  }));
if (initialActiveTab === "servantinfo") {
  ensureIndex();
  loadServantInfo();
} else if (initialActiveTab === "bond") {
  ensureIndex();
  ServantData.loadFullTraits().catch(() => {});
  ServantData.loadBondGrowth().catch(() => {});
  loadBond();
} else if (initialActiveTab === "event") {
  loadEvent();
} else {
  ensureIndex();
  ServantData.loadFullTraits().catch(() => {});
  loadCEFilter();
}

document.addEventListener("DOMContentLoaded", () => {
  // Determine active tab before initializing apps
  const activeTab = getSavedActiveTab();

  // CEFilterApp init — loaded on demand when cefilter is active or selected
  const initCEFilter = async () => {
    try {
      const [, , { CEFilterApp }] = await Promise.all([ensureIndex(), ServantData.loadFullTraits(), loadCEFilter()]);
      let selectorsReady = null;
      let selectorOpenSeq = 0;
      const ensureSelectors = () => {
        if (!selectorsReady) {
          selectorsReady = Promise.all([
            loadSelectors(),
            import("./tab-styles.js").then((m) => m.loadTabStylesheet("modals")),
          ])
            .then(([mod]) => {
              mod.CEFilterPicker.init();
              mod.CEServantOverlap.init(() => CEFilterApp.computeAllCEMatches());
              mod.ServantSelector.init();
              return mod;
            })
            .catch((err) => {
              selectorsReady = null;
              throw err;
            });
        }
        return selectorsReady;
      };
      CEFilterApp.init({
        warmSelectors: () => {
          void ensureSelectors().catch(() => {});
        },
        openFilterPicker: async () => {
          const seq = ++selectorOpenSeq;
          const { CEFilterPicker } = await ensureSelectors();
          if (seq !== selectorOpenSeq) return;
          CEFilterPicker.open({
            onApply: (selectedCEs) => {
              CEFilterApp.state.selectedCEs = selectedCEs;
              CEFilterApp.state.currentPage = 1;
              CEFilterApp.render();
            },
            getSelectedCEs: () => CEFilterApp.state.selectedCEs,
            getCEMatches: () => CEFilterApp.computeAllCEMatches(),
            getCEMatchEntries: () => CEFilterApp._ceMatchEntriesIndex,
          });
        },
        openOverlap: async (entry) => {
          const seq = ++selectorOpenSeq;
          const { CEServantOverlap } = await ensureSelectors();
          if (seq !== selectorOpenSeq) return;
          CEServantOverlap.open(entry);
        },
        openServantPicker: async (opts) => {
          const seq = ++selectorOpenSeq;
          const { ServantSelector } = await ensureSelectors();
          if (seq !== selectorOpenSeq) return;
          ServantSelector.open(0, false, { onApply: opts.onApply }, opts);
        },
      });
    } catch (e) {
      console.warn("Failed to load Bond Gain CE module:", e);
      recoverFromStaleChunk();
    }
  };

  // Lazy-load servant info tab
  const initServantInfo = async () => {
    try {
      const [, mod] = await Promise.all([ensureIndex(), loadServantInfo()]);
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
        ensureIndex(),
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

  /* One init shared by the tab switch, the active-tab boot and the changelog jump: each lazy module's
     own `_initialized` guard would let a second caller return before its awaits fill the tab. */
  let _eventInitPromise = null;
  const initEventOnce = () => (_eventInitPromise ||= initEvent());
  let _servantInfoInitPromise = null;
  const initServantInfoOnce = () => (_servantInfoInitPromise ||= initServantInfo());
  let _ceFilterInitPromise = null;
  const initCEFilterOnce = () => (_ceFilterInitPromise ||= initCEFilter());

  const isConstrainedConnection = () => {
    const conn = typeof navigator !== "undefined" ? navigator.connection : null;
    return Boolean(conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g");
  };

  TabNavigator.init(initCEFilterOnce, initBond, initEventOnce, initServantInfoOnce, {
    servantinfo: (intent) => {
      if (intent === "hover" && isConstrainedConnection()) return false;
      if (intent === "hover") prefetchTabStylesheet("servantinfo", { allowPreload: true });
      if (intent === "switch") ensureIndex();
      return loadServantInfo();
    },
    cefilter: (intent) => {
      if (intent === "hover" && isConstrainedConnection()) return false;
      if (intent === "hover") prefetchTabStylesheet("cefilter", { allowPreload: true });
      const tasks = [loadCEFilter()];
      if (intent === "switch") tasks.push(ensureIndex(), ServantData.loadFullTraits?.());
      return Promise.all(tasks);
    },
    bond: (intent) => {
      if (intent === "hover" && isConstrainedConnection()) return false;
      if (intent === "hover") prefetchTabStylesheet("bond", { allowPreload: true });
      const tasks = [loadBond()];
      if (intent === "switch") {
        tasks.push(ensureIndex(), ServantData.loadFullTraits?.(), ServantData.loadBondGrowth?.());
      }
      return Promise.all(tasks);
    },
    event: (intent) => {
      if (intent === "hover" && isConstrainedConnection()) return false;
      if (intent === "hover") prefetchTabStylesheet("event", { allowPreload: true });
      return loadEvent();
    },
  });

  /* Flag icon: zero network at boot. The newest changelog ts is baked into <html
     data-changelog-ts> at build time and compared with the last open, kept in localStorage. */
  const latestChangelogTs = Number(document.documentElement.dataset.changelogTs || 0);
  const changelogDot = document.getElementById("changelogDot");
  if (changelogDot) {
    let seenChangelogTs = 0;
    try {
      seenChangelogTs = Number(localStorage.getItem(CHANGELOG_SEEN_KEY) || 0);
    } catch (_e) {
      /* ignore */
    }
    if (latestChangelogTs > seenChangelogTs) changelogDot.hidden = false;
  }

  const switchToTab = (tab) => {
    const btn = document.getElementById(`tab-${tab}`);
    if (btn && !btn.classList.contains("active")) btn.click();
  };

  /* Changelog row click. A servant row switches the background tab and opens the Servant Info detail
     modal on top of the (still open) changelog, restoring focus to the clicked row on close. A CE row
     selects that one CE in the CE Filter; an event row selects the synced event in the Event Shop
     picker (its `change` handler re-hydrates the whole tab). */
  const navigateFromChangelog = async (entry, openerEl) => {
    if (entry.type === "new_ce") {
      switchToTab("cefilter");
      await initCEFilterOnce();
      const mod = await loadCEFilter();
      mod.CEFilterApp.selectSingleCE(entry.ceId);
      return;
    }
    if (entry.type === "new_event") {
      switchToTab("event");
      await initEventOnce();
      /* The row is scoped to its own region, so hand the server + event to the Event Shop, which
         switches the server picker first and then selects the event in the repopulated list. */
      const mod = await loadEvent();
      await mod.selectEventByServer(entry.server, entry.eventId);
      return;
    }
    switchToTab("servantinfo");
    await initServantInfoOnce();
    const mod = await loadServantInfo();
    /* A Spiritron Dress row carries a costumeId; hand it along so the Saint Graph carousel opens on
       that dress instead of Ascension 1. Other servant rows open on the default stage. */
    const options = entry.type === "new_costume" && entry.costumeId ? { costumeId: entry.costumeId } : undefined;
    await mod.openServantDetailById(entry.svtId, openerEl, options);
  };

  document.getElementById("changelogToggle")?.addEventListener("click", () => {
    if (changelogDot) changelogDot.hidden = true;
    try {
      localStorage.setItem(CHANGELOG_SEEN_KEY, String(latestChangelogTs));
    } catch (_e) {
      /* ignore */
    }
    import("./changelog-modal.js")
      .then((mod) => mod.openChangelogModal({ onNavigate: navigateFromChangelog }))
      .catch((e) => console.warn("Failed to open changelog:", e));
  });

  // Eagerly init ONLY the active tab — after the saved locale is in place, so its
  // first render (servant names, filter labels) is not English.
  const startActiveTab = () => {
    if (activeTab === "servantinfo") {
      initServantInfoOnce();
    } else if (activeTab === "event") {
      initEventOnce();
    } else if (activeTab === "bond") {
      initBond();
    } else {
      initCEFilterOnce();
    }
  };
  if (initialLangReady) {
    void initialLangReady.finally(startActiveTab);
  } else {
    startActiveTab();
  }

  // Warm inactive tab stylesheets on idle so first tab switches are instant
  const scheduleIdleCssPrefetch = () => {
    if (isConstrainedConnection()) {
      return;
    }
    const run = () => {
      for (const tab of VALID_TABS) {
        if (tab !== activeTab) prefetchTabStylesheet(tab, { allowPreload: true });
      }
      prefetchTabStylesheet("modals", { allowPreload: true });
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(run, { timeout: 2000 });
    } else {
      setTimeout(run, 2000);
    }
  };
  if (typeof window !== "undefined") {
    if (document.readyState === "complete") {
      scheduleIdleCssPrefetch();
    } else {
      window.addEventListener("load", scheduleIdleCssPrefetch, { once: true });
    }
  }

  /* Background scroll lock for the static modals. The lazily-appended #changelogModal binds the same
     helper in changelog-modal.js buildModal(). The scrollbar keeps its track and the page keeps its
     position, unlike an `overflow: hidden` lock.
     shortcut: keyboard scrolling (PageDown, arrows) and dragging the page scrollbar still move the
     background; add a keydown guard here if the owner wants a hard lock. */
  for (const modal of document.querySelectorAll(".servant-modal")) bindModalScrollLock(modal);
});

if (typeof window !== "undefined" && !import.meta.env?.DEV && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    // updateViaCache: "none" keeps GitHub Pages' 10-minute max-age=600 off sw.js, so a new
    // worker is fetched on every load instead of being pinned by the browser HTTP cache.
    navigator.serviceWorker
      .register(assetUrl("sw.js"), { scope: assetUrl(""), updateViaCache: "none" })
      .catch((err) => {
        console.warn("Service worker registration failed:", err);
      });
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      () => {
        // Only an upgrade reloads: a first-ever install has no controller, and the sessionStorage
        // stamp stops a SW update and the build-id checker from double-reloading.
        if (!hadController) return;
        try {
          const last = Number(window.sessionStorage.getItem("fgo_sw_reload_ts") || 0);
          if (Date.now() - last < 10000) return;
          window.sessionStorage.setItem("fgo_sw_reload_ts", String(Date.now()));
        } catch (_e) {
          /* ignore */
        }
        window.location.reload();
      },
      { once: true },
    );
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "FGO_STALE_CHUNK") {
        recoverFromStaleChunk();
      }
    });
  });
}
