import { BOND_CONSTANTS, SERVANT_MAX_SLOTS, GRAND_CLASSES, GRAND_DIFFICULTIES } from "./constants.js";
import { Validator } from "./domain.js";
import { questSelectorMethods } from "./bond/quest-selector.js";
import { defaultSlot, partySlotMethods } from "./bond/party-slots.js";
import { resultsRenderMethods } from "./bond/results-render.js";
import { persistenceMethods } from "./bond/persistence.js";
import { createStore } from "./state.js";
import { loadTabStylesheet } from "./tab-styles.js";
import { onLanguageChange } from "./i18n.js";

export const BondApp = {
  state: null,
  elements: {},
  _refs: null,
  _selectorsPromise: null,
  _selectorsInitialized: false,
  _selectorOpenSeq: 0,
  _store: null,
  _calcRequestId: 0,
  /* The teapot count box and its switch live in the page markup, not in buildServantSlots(), so they
     are kept apart from `elements`, which that builder clears on every re-render. */
  _teapotInputs: null,

  cancelPendingCalculation() {
    this._calcRequestId++;
    const calcBtn = document.getElementById("bondCalculateBtn");
    if (calcBtn) calcBtn.removeAttribute?.("aria-busy");
  },

  configure(refs) {
    // refs = { ServantSelector, AscensionSelector, CESelector, CESubSelector, ServantDrag }
    this._refs = refs;
    this._selectorsPromise = null;
    this._selectorsInitialized = false;
  },

  async _loadSelectors() {
    if (this._refs && this._selectorsInitialized) return this._refs;
    if (!this._selectorsPromise) {
      const loader = this._refs
        ? Promise.resolve(this._refs)
        : import("./selectors.js").then((mod) => {
            this._refs = mod;
            return mod;
          });
      this._selectorsPromise = Promise.all([loader, loadTabStylesheet("modals")])
        .then(([refs]) => {
          if (!this._selectorsInitialized) {
            refs.ServantSelector.init();
            refs.AscensionSelector.init();
            refs.ServantDrag.init({
              onSwap: (fromIndex, toIndex) => {
                this.flushInputsToState();
                const temp = this.state.slots[fromIndex];
                this.state.slots[fromIndex] = this.state.slots[toIndex];
                this.state.slots[toIndex] = temp;
                this.saveState();
                this._notifySlots([fromIndex, toIndex]);
              },
            });
            refs.CESelector.init();
            refs.CESubSelector.init();
            this._selectorsInitialized = true;
          }
          return refs;
        })
        .catch((err) => {
          this._selectorsPromise = null;
          throw err;
        });
    }
    return this._selectorsPromise;
  },

  _createServantCallbacks(slotIndex) {
    return {
      onSelect: (_slotIdx, servantId, ascension) => this.setServant(slotIndex, servantId, ascension),
      onPendingRemove: () => {
        this.flushInputsToState();
        this.state.slots[slotIndex] = defaultSlot();
        this.saveState();
        this.buildServantSlots();
      },
      onBack: async (backIdx) => {
        const refs = await this._loadSelectors();
        refs.ServantSelector.open(backIdx, false, this._createServantCallbacks(backIdx), this._pickerOptions());
      },
    };
  },

  /* One callback set per (slot, position). The selectors only carry a number through to
     onPendingRemove, so the position they hand back is ignored in favour of the closed-over one. */
  _createCECallbacks(slotIndex, position) {
    return {
      onSelect: (_position, ceId, optionId) => this.setCE(slotIndex, position, ceId, optionId),
      onPendingRemove: () => this.removeCE(slotIndex, position),
    };
  },

  init() {
    if (this._initialized) return;
    this._initialized = true;
    const saved = this.loadState();
    this.state = saved || {
      slots: Array.from({ length: SERVANT_MAX_SLOTS }, () => defaultSlot()),
      questMain: "fq",
      questClass: GRAND_CLASSES[0].key,
      questDiff: GRAND_DIFFICULTIES[0].key,
      customRecLv: BOND_CONSTANTS.DEFAULT_REC_LV,
      customAp: BOND_CONSTANTS.DEFAULT_CUSTOM_AP,
      customTier: "",
      raidAp: BOND_CONSTANTS.DEFAULT_RAID_AP,
      raidRecLv: BOND_CONSTANTS.DEFAULT_RAID_REC_LV,
      raidTier: "",
      maxAp: BOND_CONSTANTS.DEFAULT_MAX_AP,
      teapotCount: 0,
      teapotOn: false,
      // Parties filed by quest choice; the live one is `slots`, so its own key is absent here.
      parties: {},
    };

    this.initQuestSelects();

    this._store = createStore(this.state);
    this._store.subscribe("party:slots", (_state, payload) => {
      this._reconcileSlots(payload?.indices);
    });

    // Build servant slots (each card renders its own essences)
    this.buildServantSlots();

    // Calculate button
    const calcBtn = document.getElementById("bondCalculateBtn");
    if (calcBtn) {
      calcBtn.addEventListener("click", () => this.calculate());
    }

    // Max AP (for Golden Fruit conversion)
    const maxApInput = document.getElementById("maxApInput");
    if (maxApInput) {
      maxApInput.value = this.state.maxAp;
      maxApInput.addEventListener("change", () => {
        this.state.maxAp = Validator.clamp(maxApInput.value, 1, BOND_CONSTANTS.MAX_PLAYER_AP);
        maxApInput.value = this.state.maxAp;
        this.saveState();
      });
    }

    // Stargazer's Teapot: how many the player holds, and whether the plan spends them.
    const teapotCount = document.getElementById("teapotCountInput");
    const teapotToggle = document.getElementById("teapotToggle");
    if (teapotCount && teapotToggle) {
      this._teapotInputs = { count: teapotCount, toggle: teapotToggle };
      teapotCount.value = this.state.teapotCount;
      teapotToggle.checked = this.state.teapotOn;
      // Saving only: the teapot changes what the *next* plan costs, so pricing stays the Calculate button's job.
      const syncTeapot = () => {
        this.state.teapotCount = Validator.clamp(teapotCount.value, 0, BOND_CONSTANTS.MAX_TEAPOT_COUNT);
        teapotCount.value = this.state.teapotCount;
        this.state.teapotOn = teapotToggle.checked;
        this.saveState();
      };
      teapotCount.addEventListener("change", syncTeapot);
      teapotToggle.addEventListener("change", syncTeapot);
    }

    const servantGrid = document.getElementById("servantGrid");
    if (servantGrid) {
      const warmSelectors = () => {
        void this._loadSelectors();
      };
      servantGrid.addEventListener("pointerenter", warmSelectors, { once: true });
      servantGrid.addEventListener("focusin", warmSelectors, { once: true });
      servantGrid.addEventListener("pointerdown", warmSelectors, { once: true });
      servantGrid.addEventListener("dragstart", warmSelectors, { once: true });
      servantGrid.setAttribute("data-hydrated", "1");
    }

    onLanguageChange(() => {
      this.flushInputsToState();
      this.buildServantSlots();
    });
  },

  ...questSelectorMethods,

  ...partySlotMethods,

  ...resultsRenderMethods,

  ...persistenceMethods,
};
