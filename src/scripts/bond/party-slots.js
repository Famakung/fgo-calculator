import { BOND_CONSTANTS, SERVANT_MAX_SLOTS } from "../constants.js";
import { Validator, SlotCEs } from "../domain.js";
import { ServantData } from "../data.js";
import { CEById, TraitNames } from "../ce-data.js";
import { DOMFactory, createProgressiveLoader } from "../presentation.js";

/* One servant slot's shape. Every place a slot is created or cleared goes through here, so a new
   field is added once instead of in each of the eight copies this replaced. */
export function defaultSlot(overrides = {}) {
  return {
    servantId: null,
    bondNeeded: 0,
    bondLevel: BOND_CONSTANTS.MIN_BOND_LEVEL,
    targetLevel: BOND_CONSTANTS.MIN_BOND_LEVEL + 1,
    type: "normal",
    maxBond: false,
    bond15: false,
    ascension: null,
    ces: [],
    grand: false,
    ...overrides,
  };
}

export const partySlotMethods = {
  /* ============================================
     PARTY PER QUEST CHOICE
     ============================================ */
  /* Which party is on screen: one per Grand Duel choice, and the shared one (`""`) for Free Quest or no
     quest at all. A class not picked yet counts as "all", so entering Grand Duel never opens an orphan. */
  _partyKey() {
    return this.state.questMain === "gd" ? this.state.questClass || "all" : "";
  },

  /* Put the party on screen away under its own key before the quest moves off it. Copied, so the stored
     party and the live array stop sharing slot objects the moment the rack is rebuilt. */
  stashParty() {
    this.flushInputsToState();
    const party = this.state.slots.map((slot) => ({ ...slot, ces: [...slot.ces] }));
    // A rack with nobody in it carries nothing worth filing — an absent key already means empty, and
    // twelve of these per save would only bloat localStorage.
    if (party.some((slot) => slot.servantId)) this.state.parties[this._partyKey()] = party;
  },

  /* The other choice's party, or an empty rack: a save from before parties existed has nothing filed by
     class, so every Grand Duel choice starts blank and fills itself up. */
  applyParty() {
    this.cancelPendingCalculation?.();
    const key = this._partyKey();
    const stored = this.state.parties[key];
    this.state.slots = stored || Array.from({ length: SERVANT_MAX_SLOTS }, () => defaultSlot());
    // The live party travels as `state.slots`, so its key must not be written twice.
    if (stored) delete this.state.parties[key];
    this.buildServantSlots();
  },

  removeSlot(index) {
    this.cancelPendingCalculation?.();
    this.flushInputsToState();
    this.state.slots[index] = defaultSlot();
    this.saveState();
    this._notifySlots([index]);
  },

  /* The bonus line the old CE card printed under each portrait. It now only feeds the chip's title and
     alt text, since the card keeps the essence to a portrait. */
  _ceBonusText(ce, ceEntry, isSupport) {
    const bonus = SlotCEs.rate(ce, isSupport);
    if (typeof ceEntry === "object" && ceEntry.groupId) {
      return ce.flatBonus > 0 ? `+${ce.flatBonus} pts All` : `+${bonus}% All`;
    }
    if (ce.traitGroups.length > 0) {
      const groups = ce.traitGroups.map((group) => group.map((t) => TraitNames[t] || t).join(" or ")).join(" and ");
      return `+${bonus}% ${groups}`;
    }
    if (ce.traits.length === 0) return `+${bonus}% All`;
    const traitNames = ce.traits.map((t) => TraitNames[t] || t);
    const joiner = ce.matchAll ? " and " : " or ";
    return `+${bonus}% ${traitNames.join(joiner)}`;
  },

  /* A blank position, or a pending hole the picker owns. */
  _buildCEAddChip(slotIndex, position) {
    const chip = DOMFactory.el("div", ["ce-chip", "ce-chip--add"], {
      role: "button",
      tabindex: "0",
      "aria-label": "Add craft essence",
    });
    chip.textContent = "+";
    chip.title = "Add craft essence";
    const activate = () => this.addCE(slotIndex, position);
    chip.addEventListener("click", activate);
    chip.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });
    return chip;
  },

  /* One position of the slot's essence list: a 64px portrait and nothing else \u2014 the name and the bonus
     live in the chip's title and in the results card. An id that no longer resolves still gets a chip
     (the id as its text) so the player can always remove it. */
  _buildCEChip(slotData, slotIndex, position, ceQueue = null) {
    const ceEntry = slotData.ces[position];
    if (!ceEntry) return this._buildCEAddChip(slotIndex, position);

    const grouped = typeof ceEntry === "object" && ceEntry.groupId;
    const ce = CEById.get(grouped ? ceEntry.groupId : ceEntry);
    const option = grouped && ce && ce.options ? ce.options.find((o) => o.id === ceEntry.optionId) : null;
    const ceName = grouped ? (option ? option.name : ce ? ce.name : ceEntry.groupId) : ce ? ce.name : ceEntry;
    const ceImage = grouped ? (option ? option.image : ce ? ce.image : null) : ce ? ce.image : null;
    const idText = grouped ? ceEntry.groupId : ceEntry;

    const chip = DOMFactory.el("div", "ce-chip", {
      role: "button",
      tabindex: "0",
      "aria-label": `Change ${ceName}`,
    });
    chip.title = ce ? `${ceName} \u00b7 ${this._ceBonusText(ce, ceEntry, slotData.type === "support")}` : ceName;
    if (ceImage) {
      const img = ceQueue
        ? DOMFactory.createDeferredImg("ce-chip-img", { alt: ceName })
        : DOMFactory.createLazyImg(ceImage, "ce-chip-img", { alt: ceName });
      DOMFactory.addSimpleFallback(img, "ce-chip-fallback", idText);
      if (ceQueue) ceQueue.push({ img, src: ceImage });
      chip.appendChild(img);
    } else {
      const fb = DOMFactory.el("div", "ce-chip-fallback");
      fb.textContent = idText;
      chip.appendChild(fb);
    }

    const openSelector = async () => {
      const seq = ++this._selectorOpenSeq;
      const callbacks = this._createCECallbacks(slotIndex, position);
      const refs = await this._loadSelectors();
      if (seq !== this._selectorOpenSeq) return;
      refs.CESelector.open(position, false, callbacks);
    };
    // Click to re-pick this position via main CE selector.
    chip.addEventListener("click", openSelector);
    chip.addEventListener("keydown", (e) => {
      if (e.target !== chip) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openSelector();
      }
    });

    const removeBtn = DOMFactory.el("button", "ce-chip-x", { type: "button" });
    removeBtn.textContent = "\u2715";
    removeBtn.title = "Remove craft essence";
    removeBtn.setAttribute("aria-label", `Remove ${ceName}`);
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.removeCE(slotIndex, position);
    });
    chip.appendChild(removeBtn);

    return chip;
  },

  /* The card's own essence block: a bordered field labelled "Craft Essence" holding the Grand Servant
     tick and one chip per position the slot can wear. The tick belongs to Grand Duel alone — a Free Quest
     party never wears two essences, so it is not offered the choice. Building the row or leaving it out
     (never hiding it) is what the house does for fields a state cannot use, and a quest change already
     rebuilds the rack through applyParty(), so the tick appears and goes with it. */
  _buildSlotCEs(slotData, slotIndex, ceQueue = null) {
    const block = DOMFactory.el("div", "slot-ce-block");
    const grandOn = this.state.questMain === "gd";

    const label = DOMFactory.el("label", "bond-input-box-label", grandOn ? { for: `slotGrand_${slotIndex}` } : {});
    label.textContent = "Craft Essence";
    block.appendChild(label);

    if (grandOn) {
      const grandCheckbox = DOMFactory.el("input", "bond-checkbox", {
        type: "checkbox",
        id: `slotGrand_${slotIndex}`,
      });
      if (slotData.grand) grandCheckbox.checked = true;
      const grandText = DOMFactory.el("span");
      grandText.textContent = "Grand Servant";
      const grandLabel = DOMFactory.el("label", "bond-checkbox-label");
      grandLabel.appendChild(grandCheckbox);
      grandLabel.appendChild(grandText);
      const checkboxRow = DOMFactory.el("div", "bond-checkbox-row");
      checkboxRow.appendChild(grandLabel);
      block.appendChild(checkboxRow);

      grandCheckbox.addEventListener("change", () => {
        this.flushInputsToState();
        slotData.grand = grandCheckbox.checked;
        SlotCEs.trim(slotData); // unticking drops the second essence, no confirmation, no restore
        this.saveState();
        this._notifySlots([slotIndex]);
      });
    }

    const strip = DOMFactory.el("div", "slot-ce-strip");
    const chips = document.createDocumentFragment();
    for (let position = 0; position < SlotCEs.capacity(slotData); position++) {
      chips.appendChild(this._buildCEChip(slotData, slotIndex, position, ceQueue));
    }
    strip.replaceChildren(chips);
    block.appendChild(strip);

    return block;
  },

  setCE(slotIndex, position, ceId, optionId) {
    this.cancelPendingCalculation?.();
    const slot = this.state.slots[slotIndex];
    if (!slot || position < 0 || position >= SlotCEs.capacity(slot)) return;
    slot.ces[position] = optionId ? { groupId: ceId, optionId: optionId } : ceId;
    this.saveState();
    this._notifySlots([slotIndex]);
  },

  removeCE(slotIndex, position) {
    this.cancelPendingCalculation?.();
    const slot = this.state.slots[slotIndex];
    if (!slot) return;
    slot.ces.splice(position, 1);
    this.saveState();
    this._notifySlots([slotIndex]);
  },

  /* Pending Slot: the hole is a null in the slot's own list, so partyPool skips it while the picker is
     open and cancelling splices it back out. */
  async addCE(slotIndex, position) {
    const seq = ++this._selectorOpenSeq;
    const refs = await this._loadSelectors();
    if (seq !== this._selectorOpenSeq) return;
    const slot = this.state.slots[slotIndex];
    if (!slot) return;
    slot.ces[position] = null;
    this._notifySlots([slotIndex]);
    refs.CESelector.open(position, true, this._createCECallbacks(slotIndex, position));
  },

  _notifySlots(indices) {
    if (this._store) {
      this._store.notify("party:slots", { indices });
    } else {
      this._reconcileSlots(indices);
    }
  },

  _reconcileSlots(indices = null) {
    const grid = document.getElementById("servantGrid");
    if (!grid) return;
    const hasShell =
      typeof grid.querySelectorAll === "function" &&
      grid.querySelectorAll(".servant-slot[data-slot-index]").length === SERVANT_MAX_SLOTS;
    if (!hasShell) {
      this.buildServantSlots();
      return;
    }
    const targets = Array.isArray(indices) ? indices : [0, 1, 2, 3, 4, 5];
    const portraitQueue = [];
    const ceQueue = [];
    const bondTabActive =
      document.documentElement.getAttribute("data-tab") === "bond" ||
      document.getElementById("panel-bond")?.classList.contains("active");

    for (const i of targets) {
      if (i < 0 || i >= SERVANT_MAX_SLOTS) continue;
      const existing = grid.querySelector(`.servant-slot[data-slot-index="${i}"]`);
      if (!existing) continue;
      const nextSlot = this._buildSingleSlot(i, bondTabActive, { count: 0 }, portraitQueue, ceQueue);
      existing.replaceWith(nextSlot);
    }
    this._slotImageLoader ||= createProgressiveLoader(6);
    this._slotImageLoader.start([...portraitQueue, ...ceQueue]);
  },

  flushInputsToState() {
    this.state.slots.forEach((slot, i) => {
      const input = this.elements[`slotBond_${i}`];
      if (input && (slot.type || "normal") === "normal" && !slot.maxBond) {
        slot.bondNeeded = Validator.clamp(input.value, 0, BOND_CONSTANTS.MAX_BOND_NEEDED);
      }
    });
  },

  /* Persist one slot's typed figure the moment it changes, so a reload keeps it without Calculate or
     blur. `input` never rewrites `input.value` — that would move the caret mid-typing; the `change`
     handler asks for `writeBack` to normalize what the box shows. */
  _commitSlotBond(i, { writeBack = false } = {}) {
    const slotData = this.state.slots[i];
    const input = this.elements[`slotBond_${i}`];
    if (!slotData || slotData.type !== "normal" || slotData.maxBond || !input) return;
    slotData.bondNeeded = Validator.clamp(input.value, 0, BOND_CONSTANTS.MAX_BOND_NEEDED);
    if (writeBack) input.value = String(slotData.bondNeeded);
    this.saveState();
  },

  buildServantSlots() {
    const grid = document.getElementById("servantGrid");
    if (!grid) return;
    this.elements = {};

    const frag = document.createDocumentFragment();
    const portraitQueue = [];
    const ceQueue = [];
    const bondTabActive =
      document.documentElement.getAttribute("data-tab") === "bond" ||
      document.getElementById("panel-bond")?.classList.contains("active");
    const firstPortraitState = { count: 0 };

    for (let i = 0; i < SERVANT_MAX_SLOTS; i++) {
      // Insert group labels before first slot of each group
      if (i === 0) {
        const label = DOMFactory.el("div", "bond-group-label bond-group-label--frontline");
        label.textContent = "Starting Member";
        frag.appendChild(label);
      } else if (i === BOND_CONSTANTS.FRONTLINE_SIZE) {
        const label = DOMFactory.el("div", "bond-group-label bond-group-label--backline");
        label.textContent = "Sub Member";
        frag.appendChild(label);
      }

      frag.appendChild(this._buildSingleSlot(i, bondTabActive, firstPortraitState, portraitQueue, ceQueue));
    }

    grid.replaceChildren(frag);
    this._slotImageLoader ||= createProgressiveLoader(6);
    this._slotImageLoader.start([...portraitQueue, ...ceQueue]);
  },

  _buildSingleSlot(i, bondTabActive, firstPortraitState, portraitQueue, ceQueue) {
    const slotData = this.state.slots[i] || defaultSlot();
    const isFrontline = i < BOND_CONSTANTS.FRONTLINE_SIZE;
    const slotClass = isFrontline ? "servant-slot servant-slot--frontline" : "servant-slot servant-slot--backline";
    const slot = DOMFactory.el("div", slotClass);
    slot.dataset.slotIndex = i;

    if (slotData.servantId) {
      // --- Filled slot ---
      slot.style.cursor = "grab";

      // Portrait area (clickable to open selector)
      const portraitArea = DOMFactory.el("div", "servant-slot-select-btn");
      const servant = ServantData.getServant(slotData.servantId);
      if (servant) {
        const ascension = ServantData.getDefaultAscension(slotData.servantId, slotData.ascension);
        const imgSrc = ServantData.getImageForAscension(servant.id, ascension);
        const isFirstPortrait = bondTabActive && firstPortraitState.count === 0;
        if (isFirstPortrait) firstPortraitState.count++;
        const imgAttrs = {
          alt: servant.name,
          draggable: "false",
          ...(isFirstPortrait ? { fetchpriority: "high" } : {}),
        };
        let portraitEl;
        if (servant.altImage && !servant.hasAscensions) {
          const { wrap, imgA, imgB } = DOMFactory.createDeferredSwapImg({
            className: "servant-slot-portrait",
            attrs: imgAttrs,
            fallbackId: servant.id,
          });
          portraitEl = wrap;
          portraitQueue.push({ img: imgA, src: imgSrc, altImg: imgB, altSrc: servant.altImage });
        } else {
          portraitEl = DOMFactory.createDeferredImg("servant-slot-portrait", imgAttrs);
          DOMFactory.addAscensionFallback(portraitEl, servant.id);
          portraitQueue.push({ img: portraitEl, src: imgSrc });
        }
        portraitArea.appendChild(portraitEl);
      } else {
        const fb = DOMFactory.el("div", "servant-slot-portrait-fallback");
        fb.textContent = slotData.servantId;
        portraitArea.appendChild(fb);
      }

      const selectorSlotIndex = i;
      portraitArea.addEventListener("click", async () => {
        const seq = ++this._selectorOpenSeq;
        const refs = await this._loadSelectors();
        if (seq !== this._selectorOpenSeq) return;
        refs.ServantSelector.open(
          selectorSlotIndex,
          false,
          this._createServantCallbacks(selectorSlotIndex),
          this._pickerOptions(),
        );
      });
      portraitArea.style.cursor = "pointer";

      // Badges: Frontline bonus and/or Bond >= 15 bonus (placed at top-left outside servant portrait)
      const slotType = slotData.type || "normal";
      const hasFrontlineBadge = isFrontline;
      const hasBond15Badge = slotType === "normal" && !!slotData.bond15;

      if (hasFrontlineBadge || hasBond15Badge) {
        const badgeContainer = DOMFactory.el("div", "servant-slot-frontline-badge");

        const createBadge = (isAll, percentText, titleText, altText) => {
          const item = DOMFactory.el("div", "servant-slot-badge-item");
          const badgeImg = DOMFactory.el("img", "", {
            src: "icons/bond_icon.webp",
            alt: altText,
            title: titleText,
            draggable: "false",
          });
          item.appendChild(badgeImg);

          const overlay = DOMFactory.el("div", "servant-slot-badge-overlay");
          if (isAll) {
            const scope = DOMFactory.el("span", "servant-slot-badge-scope");
            scope.textContent = "All";
            overlay.appendChild(scope);
          }
          const percent = DOMFactory.el(
            "span",
            isAll ? "servant-slot-badge-percent" : "servant-slot-badge-percent servant-slot-badge-percent--single",
          );
          percent.textContent = percentText;
          overlay.appendChild(percent);

          item.appendChild(overlay);
          return item;
        };

        // 1. Frontline bonus badge (Starting Member: +20% self for normal, +4% All for support)
        if (hasFrontlineBadge) {
          const isAll = slotType === "support";
          const percentText = isAll ? "+4%" : "+20%";
          const titleText = isAll ? "Starting member support: +4% Bond (All)" : "Starting member: +20% Bond (Self)";
          const altText = isAll ? "Support (+4% All)" : "Frontline (+20%)";
          badgeContainer.appendChild(createBadge(isAll, percentText, titleText, altText));
        }

        // 2. Bond >= 15 bonus badge (+25% All)
        // Always present in any slot if Bond >= 15 is checked; displayed below +self 20% when in starting member
        if (hasBond15Badge) {
          badgeContainer.appendChild(
            createBadge(true, "+25%", "Bond \u226515: +25% Bond (All)", "Bond \u226515 (+25% All)"),
          );
        }

        slot.appendChild(badgeContainer);
      }

      slot.appendChild(portraitArea);

      // Info area: name + type dropdown + bond input
      const info = DOMFactory.el("div", "servant-slot-info");

      const nameEl = DOMFactory.el("div", "servant-slot-name");
      const primaryName = servant ? ServantData.getAscensionName(servant.id, slotData.ascension) : slotData.servantId;
      DOMFactory.fillSwapName(nameEl, primaryName, servant?.altName);
      info.appendChild(nameEl);

      // Type dropdown
      const typeRow = DOMFactory.el("div", "input-row");
      const typeSelect = DOMFactory.el("select", "select-field", { id: `slotType_${i}` });
      const typeOpts = [
        { value: "normal", text: "Normal Servant" },
        { value: "support", text: "Support Servant" },
      ];
      typeOpts.forEach((opt) => {
        const o = DOMFactory.el("option", null, { value: opt.value });
        o.textContent = opt.text;
        if (opt.value === (slotData.type || "normal")) o.selected = true;
        typeSelect.appendChild(o);
      });
      typeRow.appendChild(typeSelect);
      info.appendChild(typeRow);

      const typeSlotIndex = i;
      typeSelect.addEventListener("change", () => {
        this.flushInputsToState();
        this.state.slots[typeSlotIndex].type = typeSelect.value;
        if (typeSelect.value === "support") {
          this.state.slots[typeSlotIndex].maxBond = false;
          this.state.slots[typeSlotIndex].bond15 = false;
        }
        this.saveState();
        this._notifySlots([typeSlotIndex]);
      });

      // Controls: checkboxes + bond required input
      const isSupport = slotType === "support";
      const isBondHidden = isSupport || !!slotData.maxBond;

      /* Checkboxes row: "Max Bond" and "Bond >=15". A support servant has neither, so the row is not
           built at all; it used to sit here invisible, holding the height of a row nobody can reach. */
      if (!isSupport) {
        const checkboxRow = DOMFactory.el("div", "bond-checkbox-row");

        const maxBondLabel = DOMFactory.el("label", "bond-checkbox-label");
        const maxBondCheckbox = DOMFactory.el("input", "bond-checkbox", {
          type: "checkbox",
          id: `slotMaxBond_${i}`,
        });
        if (slotData.maxBond) maxBondCheckbox.checked = true;
        const maxBondText = DOMFactory.el("span");
        maxBondText.textContent = "Max Bond";
        maxBondLabel.appendChild(maxBondCheckbox);
        maxBondLabel.appendChild(maxBondText);
        checkboxRow.appendChild(maxBondLabel);

        const bond15Label = DOMFactory.el("label", "bond-checkbox-label");
        const bond15Checkbox = DOMFactory.el("input", "bond-checkbox", {
          type: "checkbox",
          id: `slotBond15_${i}`,
        });
        if (slotData.bond15) bond15Checkbox.checked = true;
        const bond15Text = DOMFactory.el("span");
        bond15Text.textContent = "Bond \u226515";
        bond15Label.appendChild(bond15Checkbox);
        bond15Label.appendChild(bond15Text);
        checkboxRow.appendChild(bond15Label);

        info.appendChild(checkboxRow);

        maxBondCheckbox.addEventListener("change", () => {
          this.flushInputsToState();
          slotData.maxBond = maxBondCheckbox.checked;
          this.saveState();
          this._notifySlots([i]);
        });

        bond15Checkbox.addEventListener("change", () => {
          this.flushInputsToState();
          slotData.bond15 = bond15Checkbox.checked;
          this.saveState();
          this._notifySlots([i]);
        });
      }

      /* Bond level selects, then the point box the player reads off the in-game bond screen. A support
           or Max Bond slot prices nothing level by level, so those fields are never built for it — and
           the essence block below moves up into the space they used to reserve. */
      const bondGrowth = ServantData.getBondGrowth(slotData.servantId);
      const maxLevel = bondGrowth ? bondGrowth.length - 1 : BOND_CONSTANTS.MAX_BOND_LEVEL - 1;
      const currentLevel = Math.min(Validator.clamp(slotData.bondLevel, 0, maxLevel), maxLevel);
      const targetLevel = Math.round(Validator.clamp(slotData.targetLevel, currentLevel + 1, maxLevel + 1));
      // A slot with an empty box (fresh pick, or an old save) starts on its own level's cost. The
      // player's own figure and their own tick are left alone here; only the controls set those.
      if (bondGrowth && !slotData.bondNeeded) {
        slotData.bondNeeded = bondGrowth[currentLevel];
        this.saveState();
      }

      const levelValues = (from, to) => {
        const out = [];
        for (let v = from; v <= to; v++) out.push(v);
        return out;
      };

      if (!isBondHidden) {
        const levelBox = (refKey, labelText, id, values, selected, onChange) => {
          const box = DOMFactory.el("div", "bond-input-box");
          const label = DOMFactory.el("label", "bond-input-box-label", { for: id });
          label.textContent = labelText;
          const select = DOMFactory.el("select", "bond-input-box-field bond-level-select", { id });
          values.forEach((value) => {
            const opt = DOMFactory.el("option", null, { value: String(value) });
            opt.textContent = String(value);
            if (value === selected) opt.selected = true;
            select.appendChild(opt);
          });
          select.addEventListener("change", () => onChange(select.value));
          this.elements[refKey] = select;
          box.appendChild(label);
          box.appendChild(select);
          return box;
        };

        // Moving off a level always re-prices the box from the table — the old level's figure is stale.
        const currentBox = levelBox(
          `slotBondLv_${i}`,
          "Current Lv.",
          `slotBondLv_${i}`,
          levelValues(0, maxLevel),
          currentLevel,
          (value) => {
            this.flushInputsToState();
            const next = Math.round(Validator.clamp(value, 0, maxLevel));
            slotData.bondLevel = next;
            if (slotData.targetLevel <= next) slotData.targetLevel = next + 1;
            if (bondGrowth) slotData.bondNeeded = bondGrowth[next];
            // The +25% all-servant bonus belongs to bond 15+, so the box follows the level both ways.
            slotData.bond15 = next >= BOND_CONSTANTS.BOND_BONUS_LEVEL;
            this.saveState();
            this._notifySlots([i]);
          },
        );

        const targetBox = levelBox(
          `slotBondTgt_${i}`,
          "Target Lv.",
          `slotBondTgt_${i}`,
          levelValues(currentLevel + 1, maxLevel + 1),
          targetLevel,
          (value) => {
            this.flushInputsToState();
            slotData.targetLevel = Math.round(Validator.clamp(value, currentLevel + 1, maxLevel + 1));
            this.saveState();
          },
        );

        const levelRow = DOMFactory.el("div", "bond-level-row");
        levelRow.appendChild(currentBox);
        levelRow.appendChild(targetBox);
        info.appendChild(levelRow);

        // Bond input box with border label
        const inputBox = DOMFactory.el("div", "bond-input-box");
        const inputLabel = DOMFactory.el("label", "bond-input-box-label", { for: `slotBond_${i}` });
        inputLabel.textContent = "Next Lv. Required";
        const input = DOMFactory.el("input", "bond-input-box-field", {
          type: "number",
          id: `slotBond_${i}`,
          min: "0",
          max: String(BOND_CONSTANTS.MAX_BOND_NEEDED),
          value: String(slotData.bondNeeded || 0),
        });
        inputBox.appendChild(inputLabel);
        inputBox.appendChild(input);
        info.appendChild(inputBox);
        this.elements[`slotBond_${i}`] = input;
        input.addEventListener("input", () => this._commitSlotBond(i));
        input.addEventListener("change", () => this._commitSlotBond(i, { writeBack: true }));
      }

      // The essences belong to this card, so they follow the point box — or take its place.
      info.appendChild(this._buildSlotCEs(slotData, i, ceQueue));

      // Remove button
      const removeSlotIndex = i;
      const removeBtn = DOMFactory.el("button", "servant-remove-btn", { type: "button" });
      removeBtn.textContent = "\u2715";
      removeBtn.title = "Remove servant";
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.removeSlot(removeSlotIndex);
      });
      slot.appendChild(removeBtn);

      slot.appendChild(info);
    } else {
      // --- Empty slot (Add Servant) ---
      slot.classList.add("servant-add-slot");
      slot.setAttribute("role", "button");
      slot.setAttribute("tabindex", "0");

      const addPortrait = DOMFactory.el("div", "servant-slot-portrait-fallback");
      addPortrait.textContent = "+";
      slot.appendChild(addPortrait);

      const addInfo = DOMFactory.el("div");
      const addLabel = DOMFactory.el("div", "servant-slot-name");
      addLabel.textContent = "Add Servant";
      addInfo.appendChild(addLabel);
      slot.appendChild(addInfo);

      const selectorSlotIndex = i;
      const openServantSelector = async () => {
        const seq = ++this._selectorOpenSeq;
        const refs = await this._loadSelectors();
        if (seq !== this._selectorOpenSeq) return;
        refs.ServantSelector.open(
          selectorSlotIndex,
          true,
          this._createServantCallbacks(selectorSlotIndex),
          this._pickerOptions(),
        );
      };
      slot.addEventListener("click", openServantSelector);
      slot.addEventListener("keydown", (e) => {
        if (e.target !== slot) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openServantSelector();
        }
      });
    }

    return slot;
  },

  setServant(slotIndex, servantId, ascension) {
    this.cancelPendingCalculation?.();
    if (slotIndex < 0 || slotIndex >= this.state.slots.length) return;
    this.flushInputsToState();
    const slot = this.state.slots[slotIndex];
    slot.servantId = servantId;
    slot.ascension = ascension || null;
    // Every servant prices its own levels, so a new pick re-prices the box the same way a level change does.
    const growth = ServantData.getBondGrowth(servantId);
    if (growth) slot.bondNeeded = growth[Math.round(Validator.clamp(slot.bondLevel, 0, growth.length - 1))];
    this.saveState();
    this._notifySlots([slotIndex]);
  },
};
