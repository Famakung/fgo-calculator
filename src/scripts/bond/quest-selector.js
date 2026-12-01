import { BOND_CONSTANTS, QUEST_FAMILIES, GRAND_CLASSES, GRAND_DIFFICULTIES, QUEST_TIERS } from "../constants.js";
import { Validator, Quest } from "../domain.js";
import { DOMFactory } from "../presentation.js";

export const questSelectorMethods = {
  /* ============================================
     QUEST SELECTS
     ============================================ */
  /* The Select Quest card uses segmented family tabs (Free Quest, Raid Boss/Bleached Earth,
     Grand Duel), 1-tap tier/difficulty pill groups, and a live summary strip. */
  initQuestSelects() {
    const tabList = document.getElementById("bondQuestTabs");
    const gdClass = document.getElementById("bondGrandClassSelect");
    const gdDiffPills = document.getElementById("bondGrandDiffPills");
    const recLvInput = document.getElementById("freeQuestRecLv");
    const freeTierPills = document.getElementById("freeQuestTierPills");
    const customApInput = document.getElementById("customApPerRun");
    const raidTierPills = document.getElementById("raidTierPills");
    const raidRecLvInput = document.getElementById("raidRecLv");
    const raidApInput = document.getElementById("raidApPerRun");
    if (!tabList || !gdClass || !gdDiffPills) return;

    const validFamilies = new Set(QUEST_FAMILIES.map((f) => f.key));
    if (!validFamilies.has(this.state.questMain)) {
      this.state.questMain = "fq";
    }

    const tabBtns = Array.from(tabList.querySelectorAll(".bond-quest-tab-btn"));
    const selectFamily = (family) => {
      if (!validFamilies.has(family) || family === this.state.questMain) return;
      this.stashParty();
      this.state.questMain = family;
      this.applyParty();
      this._refs?.ServantSelector?.resetFilters?.();
      this.saveState();
      this.syncQuestRows();
    };

    tabBtns.forEach((btn, idx) => {
      btn.addEventListener("click", () => selectFamily(btn.dataset.questFamily));
      btn.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabBtns.length) % tabBtns.length;
        tabBtns[nextIdx].focus();
        selectFamily(tabBtns[nextIdx].dataset.questFamily);
      });
    });

    if ((gdClass.options?.length ?? 0) === 0) {
      const gdFrag = document.createDocumentFragment();
      GRAND_CLASSES.forEach((c) => {
        const opt = DOMFactory.el("option", null, { value: c.key });
        opt.textContent = c.name;
        gdFrag.appendChild(opt);
      });
      gdClass.replaceChildren(gdFrag);
    }
    gdClass.value = this.state.questClass;
    if (!gdClass.value) {
      gdClass.value = GRAND_CLASSES[0].key;
      this.state.questClass = GRAND_CLASSES[0].key;
    }
    gdClass.addEventListener("change", () => {
      this.stashParty();
      if (!gdClass.value) gdClass.value = GRAND_CLASSES[0].key;
      this.state.questClass = gdClass.value;
      this.applyParty();
      this._refs?.ServantSelector?.resetFilters?.();
      this.saveState();
      this.syncQuestSummary();
    });

    this._initTierPills(
      gdDiffPills,
      GRAND_DIFFICULTIES.map((d) => ({
        value: d.key,
        label: d.lv.replace(/^Lv\./, ""),
        ariaLabel: d.lv,
      })),
      "questDiff",
      GRAND_DIFFICULTIES[0].key,
    );

    if (freeTierPills) {
      this._initTierPills(
        freeTierPills,
        QUEST_TIERS.map((t) => ({ value: t.key, label: t.label, ariaLabel: t.label })),
        "customTier",
        "",
      );
    }

    if (raidTierPills) {
      this._initTierPills(
        raidTierPills,
        QUEST_TIERS.map((t) => ({ value: t.key, label: t.label, ariaLabel: t.label })),
        "raidTier",
        "",
      );
    }

    this._questSelects = { tabList, tabBtns, gdClass };

    if (recLvInput) {
      recLvInput.value = this.state.customRecLv;
      recLvInput.addEventListener("input", () => {
        const parsed = parseFloat(recLvInput.value);
        if (!isNaN(parsed)) {
          this.state.customRecLv = Math.floor(
            Validator.clamp(parsed, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
          );
          this.saveState();
        }
        this.syncFreeQuestBondDisplay(isNaN(parsed) ? BOND_CONSTANTS.MIN_REC_LV : this.state.customRecLv);
      });
      recLvInput.addEventListener("change", () => {
        this.state.customRecLv = Math.floor(
          Validator.clamp(recLvInput.value, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
        );
        recLvInput.value = this.state.customRecLv;
        this.syncFreeQuestBondDisplay();
        this.saveState();
      });
    }
    if (customApInput) {
      customApInput.value = this.state.customAp;
      customApInput.addEventListener("input", () => {
        const parsed = parseFloat(customApInput.value);
        if (!isNaN(parsed)) {
          this.state.customAp = Validator.clamp(parsed, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
          this.saveState();
        }
        this.syncQuestSummary();
      });
      customApInput.addEventListener("change", () => {
        this.state.customAp = Validator.clamp(customApInput.value, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
        customApInput.value = this.state.customAp;
        this.syncQuestSummary();
        this.saveState();
      });
    }
    if (raidRecLvInput) {
      raidRecLvInput.value = this.state.raidRecLv ?? BOND_CONSTANTS.DEFAULT_RAID_REC_LV;
      raidRecLvInput.addEventListener("input", () => {
        const parsed = parseFloat(raidRecLvInput.value);
        if (!isNaN(parsed)) {
          this.state.raidRecLv = Math.floor(
            Validator.clamp(parsed, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
          );
          this.saveState();
        }
        this.syncRaidBondDisplay(isNaN(parsed) ? BOND_CONSTANTS.MIN_REC_LV : this.state.raidRecLv);
      });
      raidRecLvInput.addEventListener("change", () => {
        this.state.raidRecLv = Math.floor(
          Validator.clamp(raidRecLvInput.value, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
        );
        raidRecLvInput.value = this.state.raidRecLv;
        this.syncRaidBondDisplay();
        this.saveState();
      });
    }
    if (raidApInput) {
      raidApInput.value = this.state.raidAp ?? BOND_CONSTANTS.DEFAULT_RAID_AP;
      raidApInput.addEventListener("input", () => {
        const parsed = parseFloat(raidApInput.value);
        if (!isNaN(parsed)) {
          this.state.raidAp = Validator.clamp(parsed, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
          this.saveState();
        }
        this.syncQuestSummary();
      });
      raidApInput.addEventListener("change", () => {
        this.state.raidAp = Validator.clamp(raidApInput.value, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
        raidApInput.value = this.state.raidAp;
        this.syncQuestSummary();
        this.saveState();
      });
    }
    this.syncQuestRows();
    if (tabList.dataset) tabList.dataset.hydrated = "1";
  },

  _initTierPills(container, items, stateKey, fallback) {
    const valid = new Set(items.map((i) => i.value));
    if (!valid.has(this.state[stateKey])) {
      this.state[stateKey] = fallback;
    }

    let btns = Array.from(container.querySelectorAll?.(".bond-tier-pill") || []);
    if (btns.length !== items.length) {
      const frag = document.createDocumentFragment();
      btns = items.map((item) => {
        const btn = DOMFactory.el("button", "bond-tier-pill", {
          type: "button",
          role: "radio",
          "data-value": item.value,
          "aria-label": item.ariaLabel,
        });
        btn.textContent = item.label;
        frag.appendChild(btn);
        return btn;
      });
      container.replaceChildren(frag);
    }

    const syncActive = (val) => {
      btns.forEach((btn) => {
        const on = btn.dataset.value === val;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-checked", on ? "true" : "false");
        btn.tabIndex = on ? 0 : -1;
      });
    };

    const selectVal = (val) => {
      if (!valid.has(val)) return;
      this.state[stateKey] = val;
      syncActive(val);
      this.saveState();
      this.syncQuestSummary();
    };

    btns.forEach((btn, idx) => {
      btn.addEventListener("click", () => selectVal(btn.dataset.value));
      btn.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        const nextIdx = (idx + delta + btns.length) % btns.length;
        btns[nextIdx].focus();
        selectVal(btns[nextIdx].dataset.value);
      });
    });

    syncActive(this.state[stateKey]);
  },

  syncQuestSummary(overrideRecLv = null) {
    const apEl = document.getElementById("bondSummaryAp");
    const recEl = document.getElementById("bondSummaryRecLv");
    const bondEl = document.getElementById("bondSummaryBond");
    if (!apEl || !recEl || !bondEl) return;

    const main = this.state.questMain;
    let ap = this.state.customAp;
    let recText;
    let bond;

    if (main === "gd") {
      ap = Quest.apPerRun({ questMain: "gd" });
      const diffEntry = GRAND_DIFFICULTIES.find((d) => d.key === this.state.questDiff) || GRAND_DIFFICULTIES[0];
      recText = diffEntry.lv.replace(/^Lv\./, "");
      bond = Quest.bondPerRun({ questMain: "gd", questDiff: this.state.questDiff });
    } else if (main === "rb") {
      ap = this.state.raidAp ?? BOND_CONSTANTS.DEFAULT_RAID_AP;
      const recLv = overrideRecLv ?? this.state.raidRecLv ?? BOND_CONSTANTS.DEFAULT_RAID_REC_LV;
      recText = `${recLv}${this.state.raidTier || ""}`;
      bond = Quest.raidQuestBond(recLv, this.state.raidTier);
    } else {
      const recLv = overrideRecLv ?? this.state.customRecLv;
      recText = `${recLv}${this.state.customTier || ""}`;
      bond = Quest.freeQuestBond(recLv, this.state.customTier);
    }

    apEl.textContent = String(ap);
    recEl.textContent = recText;
    bondEl.textContent = bond.toLocaleString();
  },

  syncFreeQuestBondDisplay(recLv = this.state.customRecLv) {
    this.syncQuestSummary(recLv);
  },

  syncRaidBondDisplay(recLv = this.state.raidRecLv) {
    this.syncQuestSummary(recLv);
  },

  syncGrandBondDisplay() {
    this.syncQuestSummary();
  },

  /* Only the panel belonging to the chosen family shows via html[data-bond-quest]. */
  syncQuestRows() {
    const freeOn = this.state.questMain === "fq";
    const grandOn = this.state.questMain === "gd";
    const raidOn = this.state.questMain === "rb";
    this._syncQuestAttributes(freeOn, grandOn, raidOn);
    this._questSelects?.tabBtns?.forEach((btn) => {
      const on = btn.dataset.questFamily === this.state.questMain;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    this.syncQuestSummary();
  },

  _syncQuestAttributes(freeOn, grandOn, raidOn = false) {
    const de = document.documentElement;
    if (freeOn) {
      de.setAttribute("data-bond-quest", "fq");
    } else if (grandOn) {
      de.setAttribute("data-bond-quest", "gd");
    } else if (raidOn) {
      de.setAttribute("data-bond-quest", "rb");
    } else {
      de.removeAttribute("data-bond-quest");
    }
  },

  /* A Grand Duel class choice limits the party, so the servant picker opens already filtered to those
     classes and locked to them. Everywhere else the player filters the list themselves. */
  _pickerOptions() {
    return this.state.questMain === "gd" ? { lockClasses: Quest.classIds(this.state.questClass) } : {};
  },
};
