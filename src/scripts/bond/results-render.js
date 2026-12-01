import { BOND_CONSTANTS, GRAND_CLASSES } from "../constants.js";
import { Validator, TraitMatcher, SlotCEs, Teapot, Quest } from "../domain.js";
import { ServantData, CEById } from "../data.js";
import { DOMFactory, createProgressiveLoader } from "../presentation.js";

export const resultsRenderMethods = {
  calculate() {
    // Determine quest bond/run: Free Quest computes from REC Lv., Grand Duel reads difficulty,
    // Raid Boss / Storm Pod scales Free Quest * 2 by its tier steps.
    const recLvInput = document.getElementById("freeQuestRecLv");
    const customApInput = document.getElementById("customApPerRun");
    const raidRecLvInput = document.getElementById("raidRecLv");
    const raidApInput = document.getElementById("raidApPerRun");
    const maxApInput = document.getElementById("maxApInput");
    if (recLvInput) {
      this.state.customRecLv = Math.floor(
        Validator.clamp(recLvInput.value, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
      );
      recLvInput.value = this.state.customRecLv;
      this.syncFreeQuestBondDisplay();
    }
    if (customApInput) {
      this.state.customAp = Validator.clamp(customApInput.value, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
      customApInput.value = this.state.customAp;
    }
    if (raidRecLvInput) {
      this.state.raidRecLv = Math.floor(
        Validator.clamp(raidRecLvInput.value, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV),
      );
      raidRecLvInput.value = this.state.raidRecLv;
      this.syncRaidBondDisplay();
    }
    if (raidApInput) {
      this.state.raidAp = Validator.clamp(raidApInput.value, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
      raidApInput.value = this.state.raidAp;
    }
    if (maxApInput) {
      this.state.maxAp = Validator.clamp(maxApInput.value, 1, BOND_CONSTANTS.MAX_PLAYER_AP);
      maxApInput.value = this.state.maxAp;
    }
    const bondPerRun = Quest.bondPerRun(this.state, this.state.customRecLv);
    const apPerRun = Quest.apPerRun(this.state, this.state.customAp);

    if (bondPerRun <= 0) {
      alert("Please select a quest or enter bond points per run.");
      return;
    }

    /* Grand Duel lets only the chosen class into the party. The picker filters to it, but a restored save
       or a class switched after the picks can leave a servant who does not belong — say so instead of
       pricing a party the game would not allow. */
    if (this.state.questMain === "gd" && Quest.classIds(this.state.questClass)) {
      const group = GRAND_CLASSES.find((c) => c.key === this.state.questClass);
      for (let i = 0; i < this.state.slots.length; i++) {
        const slot = this.state.slots[i];
        if (!slot.servantId) continue;
        const servant = ServantData.getServant(slot.servantId);
        if (!servant || Quest.matchesClass(servant.traits, this.state.questClass)) continue;
        alert(`${servant.name} cannot join a Grand Duel ${group.name} party.`);
        return;
      }
    }

    // Read all slot inputs
    const count = this.state.slots.length;
    for (let i = 0; i < count; i++) {
      const input = this.elements[`slotBond_${i}`];
      if (input) {
        this.state.slots[i].bondNeeded = Validator.clamp(input.value, 0, BOND_CONSTANTS.MAX_BOND_NEEDED);
      }
    }

    // Collect max bond / bond >= 15 servants for +25% bonus
    const maxBondServants = [];
    for (let i = 0; i < count; i++) {
      const slot = this.state.slots[i];
      if (slot.servantId && (slot.bond15 || (slot.type || "normal") === "maxbond")) {
        const servant = ServantData.getServant(slot.servantId);
        const mbAsc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        maxBondServants.push({
          servantId: slot.servantId,
          name: servant ? ServantData.getAscensionName(slot.servantId, mbAsc) : slot.servantId,
          image: servant ? ServantData.getImageForAscension(slot.servantId, mbAsc) : null,
          altImage: servant?.altImage || null,
          altName: servant?.altName || null,
        });
      }
    }
    const maxBondBonus = maxBondServants.length * BOND_CONSTANTS.MAX_BOND_BONUS_PCT;

    // Collect frontline support servants for +4% bonus
    const frontlineSupports = [];
    for (let i = 0; i < Math.min(count, BOND_CONSTANTS.FRONTLINE_SIZE); i++) {
      const slot = this.state.slots[i];
      if (slot.servantId && (slot.type || "normal") === "support") {
        const servant = ServantData.getServant(slot.servantId);
        const supAsc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        frontlineSupports.push({
          servantId: slot.servantId,
          name: servant ? ServantData.getAscensionName(slot.servantId, supAsc) : slot.servantId,
          image: servant ? ServantData.getImageForAscension(slot.servantId, supAsc) : null,
          altImage: servant?.altImage || null,
          altName: servant?.altName || null,
        });
      }
    }

    // Check for normal servants with missing bond value
    for (let i = 0; i < count; i++) {
      const slot = this.state.slots[i];
      const slotType = slot.type || "normal";
      if (slotType !== "normal") continue;
      if (!slot.servantId) continue;
      if (slot.maxBond) continue;
      const bondNeeded = slot.bondNeeded || 0;
      if (bondNeeded <= 0) {
        const servant = ServantData.getServant(slot.servantId);
        const asc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        const name = servant ? ServantData.getAscensionName(slot.servantId, asc) : "";
        alert(`Please enter bond required for ${name || "servant in slot " + (i + 1)}.`);
        return;
      }
    }

    // Stargazer's Teapot: one spent per run, and a run pays every servant in the party.
    const teapotStock = this.state.teapotOn ? Math.floor(this.state.teapotCount || 0) : 0;
    const boosted = teapotStock > 0;
    const partyPool = SlotCEs.partyPool(this.state.slots);

    // Calculate for normal servants only
    const slotResults = [];
    for (let i = 0; i < count; i++) {
      const slot = this.state.slots[i];
      const slotType = slot.type || "normal";
      if (slotType !== "normal") continue;
      if (!slot.servantId) continue;
      if (slot.maxBond) continue;

      const bondNeeded = slot.bondNeeded || 0;
      if (bondNeeded <= 0) continue;

      const servantId = slot.servantId;
      const servant = ServantData.getServant(servantId);

      // Frontline bonus: first 3 slots get +20% (applied separately)
      const isFrontline = i < BOND_CONSTANTS.FRONTLINE_SIZE;

      // Sum percentage bonuses (CEs + max bond, NOT frontline or support)
      let ceBonusPercent = maxBondBonus;
      const appliedCEs = [];
      if (isFrontline) {
        appliedCEs.push({
          id: "frontline",
          name: "Frontline",
          bonus: BOND_CONSTANTS.FRONTLINE_BONUS_PCT,
          image: "icons/bond_icon.webp",
        });
      }
      frontlineSupports.forEach((fs) => {
        appliedCEs.push({
          id: "support_" + fs.servantId,
          name: fs.name,
          bonus: 4,
          image: fs.image,
          altImage: fs.altImage,
          altName: fs.altName,
          isSupport: true,
        });
      });
      maxBondServants.forEach((mb) => {
        appliedCEs.push({
          id: "maxbond_" + mb.servantId,
          name: mb.name,
          bonus: 25,
          image: mb.image,
          altImage: mb.altImage,
          altName: mb.altName,
          isMaxBond: true,
        });
      });

      // CE trait matching + flat bonus
      const ascension = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
      const traitSet = servant ? ServantData.getTraitSetForAscension(servantId, ascension) : new Set();
      let flatBonus = 0;
      partyPool.forEach((pooled) => {
        const ceEntry = pooled.entry;
        // Resolve CE from entry (string or group object)
        let ceId, optionId;
        if (typeof ceEntry === "object" && ceEntry.groupId) {
          ceId = ceEntry.groupId;
          optionId = ceEntry.optionId;
        } else {
          ceId = ceEntry;
          optionId = null;
        }

        const ce = CEById.get(ceId);
        if (!ce) return;

        const rate = SlotCEs.rate(ce, pooled.isSupport);

        if (ce.isGroup) {
          // Grouped CE: universal bonus (percentage or flat)
          const option = ce.options ? ce.options.find((o) => o.id === optionId) : null;
          if (option) {
            if (ce.flatBonus > 0) {
              flatBonus += ce.flatBonus;
              appliedCEs.push({
                id: option.id,
                name: option.name,
                flatBonus: ce.flatBonus,
                image: option.image,
                thumbImage: option.thumbImage,
                isFlatBonus: true,
              });
            } else if (rate > 0) {
              ceBonusPercent += rate;
              appliedCEs.push({
                id: option.id,
                name: option.name,
                bonus: rate,
                image: option.image,
                thumbImage: option.thumbImage,
              });
            }
          }
        } else {
          // Normal CE: trait matching
          const matched = TraitMatcher.matches(traitSet, ce);

          if (matched) {
            ceBonusPercent += rate;
            appliedCEs.push({ ...ce, bonus: rate });
          }
        }
      });

      // Step 1: bonus = base * bonus% rounded down (just the bonus part)
      let totalBonus = Math.floor((bondPerRun * ceBonusPercent) / 100);
      // Step 2: apply frontline (+0.2) and support (+0.04 each) to multiplier and flat
      const supportMult = (frontlineSupports.length * BOND_CONSTANTS.SUPPORT_BONUS_PCT) / 100;
      const multiplier = 1 + (isFrontline ? BOND_CONSTANTS.FRONTLINE_BONUS_PCT / 100 : 0) + supportMult;
      if (multiplier > 1) {
        totalBonus = Math.floor(totalBonus * multiplier);
      }
      if (isFrontline) {
        totalBonus += Math.floor(bondPerRun * BOND_CONSTANTS.FRONTLINE_BONUS_FRACTION);
      }
      if (frontlineSupports.length > 0) {
        totalBonus += Math.floor((bondPerRun * frontlineSupports.length * BOND_CONSTANTS.SUPPORT_BONUS_PCT) / 100);
      }
      // Step 3: add flat bonus
      totalBonus += flatBonus;
      // Step 4: effectiveBond = base + totalBonus
      const effectiveBond = bondPerRun + totalBonus;
      // Step 5: a teapot-powered run pays that whole amount again, until the stock is gone.
      const perRun = boosted ? effectiveBond * BOND_CONSTANTS.TEAPOT_MULTIPLIER : effectiveBond;
      // The typed figure prices the level the player stands on; the table prices every one above it.
      const teapot = Teapot.plan({
        growth: ServantData.getBondGrowth(servantId),
        current: slot.bondLevel || 0,
        target: slot.targetLevel || 0,
        onPerRun: perRun,
        offPerRun: effectiveBond,
        typedCost: bondNeeded,
        stock: teapotStock,
      });
      const bondPlan = teapot.on;
      // What the stock left unpaid, the ordinary rate finishes.
      const offPlan = teapot.off;
      const teapotOut = teapot.out;
      const runs = teapot.runs;
      slotResults.push({
        index: i,
        servantId,
        name: servant ? ServantData.getAscensionName(servantId, ascension) : servantId,
        image: servant ? ServantData.getImageForAscension(servantId, ascension) : null,
        altImage: servant?.altImage || null,
        altName: servant?.altName || null,
        bondNeeded,
        effectiveBond,
        totalBonus,
        runs,
        bondPlan,
        teapotRuns: boosted ? runs : 0,
        teapotOffRuns: offPlan ? offPlan.total : 0,
        teapotBonus: boosted ? effectiveBond : 0,
        teapotOut,
        offPlan,
        ceBonus: ceBonusPercent,
        appliedCEs,
        isFrontline,
      });
    }

    if (slotResults.length === 0) {
      alert("Please select servants and enter bond required.");
      return;
    }

    this.saveState();

    // Show results
    const container = document.getElementById("bondResultContent");

    const portraitQueue = [];
    const badgeQueue = [];

    /* One servant's result card. A teapot plan the stock cannot finish is drawn twice: the boosted
       stretch first, then what the ordinary rate still owes once the teapots are gone. */
    const buildCard = (sr, afterTeapot = false) => {
      const runs = afterTeapot ? sr.teapotOffRuns : sr.teapotOut ? sr.teapotRuns : sr.runs;
      const bonus = afterTeapot ? sr.totalBonus : sr.totalBonus + sr.teapotBonus;
      const card = DOMFactory.el("div", "bond-result-servant-card");

      // Portrait
      if (sr.image) {
        let portraitEl;
        if (sr.altImage) {
          const { wrap, imgA, imgB } = DOMFactory.createDeferredSwapImg({
            className: "servant-slot-portrait",
            attrs: { alt: sr.name },
            fallbackId: sr.servantId,
          });
          portraitEl = wrap;
          portraitQueue.push({ img: imgA, src: sr.image, altImg: imgB, altSrc: sr.altImage });
        } else {
          portraitEl = DOMFactory.createDeferredImg("servant-slot-portrait", { alt: sr.name });
          DOMFactory.addAscensionFallback(portraitEl, sr.servantId);
          portraitQueue.push({ img: portraitEl, src: sr.image });
        }
        card.appendChild(portraitEl);
      } else {
        const fb = DOMFactory.el("div", "servant-slot-portrait-fallback");
        fb.textContent = sr.servantId;
        card.appendChild(fb);
      }

      // Name
      const nameEl = DOMFactory.el("div", "servant-slot-name");
      DOMFactory.fillSwapName(nameEl, sr.name, sr.altName);
      card.appendChild(nameEl);

      // Applied CE images grid, with the teapot last while it still pays for this servant's runs
      if (sr.appliedCEs.length > 0 || (!afterTeapot && sr.teapotRuns > 0)) {
        const ceImgGrid = DOMFactory.el("div", ["ce-badges", "grid-micro"]);
        sr.appliedCEs.forEach((ce) => {
          if (ce.isMaxBond || ce.isSupport) {
            const isMb = ce.isMaxBond;
            const wrap = DOMFactory.el("div", "bond-result-ce-maxbond-wrap");
            const title = `${ce.altName ? `${ce.name} / ${ce.altName}` : ce.name} +${ce.bonus}%`;
            const badgeAttrs = { alt: ce.name, title };
            let servantImg;
            if (ce.altImage) {
              const {
                wrap: swapWrap,
                imgA,
                imgB,
              } = DOMFactory.createDeferredSwapImg({
                className: "bond-result-ce-img",
                attrs: badgeAttrs,
                fallbackId: ce.id,
              });
              servantImg = swapWrap;
              badgeQueue.push({ img: imgA, src: ce.image, altImg: imgB, altSrc: ce.altImage });
            } else {
              servantImg = DOMFactory.createDeferredImg("bond-result-ce-img", badgeAttrs);
              DOMFactory.addSimpleFallback(servantImg, "bond-result-ce-fallback", `+${ce.bonus}%`);
              badgeQueue.push({ img: servantImg, src: ce.image });
            }
            wrap.appendChild(servantImg);
            const icon = DOMFactory.el("img", "bond-result-ce-maxbond-icon", {
              src: isMb ? "icons/bond_icon.webp" : "icons/fp_icon.webp",
              alt: isMb ? "Bond \u226515" : "Frontline Support",
              title: isMb ? "Bond \u226515 (+25%)" : "Frontline Support",
            });
            icon.onerror = () => {
              icon.style.display = "none";
            };
            wrap.appendChild(icon);
            ceImgGrid.appendChild(wrap);
          } else if (ce.isFlatBonus) {
            const ceImg = DOMFactory.createDeferredImg("bond-result-ce-img", {
              alt: ce.name,
              title: `${ce.name} +${ce.flatBonus} pts`,
            });
            DOMFactory.addSimpleFallback(ceImg, "bond-result-ce-fallback", `+${ce.flatBonus} pts`);
            badgeQueue.push({ img: ceImg, src: ce.thumbImage });
            ceImgGrid.appendChild(ceImg);
          } else {
            const ceImg = DOMFactory.createDeferredImg("bond-result-ce-img", {
              alt: ce.name,
              title: `${ce.name} +${ce.bonus}%`,
            });
            DOMFactory.addSimpleFallback(ceImg, "bond-result-ce-fallback", `+${ce.bonus}%`);
            badgeQueue.push({ img: ceImg, src: ce.thumbImage || ce.image });
            ceImgGrid.appendChild(ceImg);
          }
        });
        if (!afterTeapot && sr.teapotRuns > 0) {
          const paid = `${sr.teapotRuns} ${sr.teapotRuns === 1 ? "run" : "runs"}`;
          const teapotTitle = sr.teapotOut
            ? `Stargazer's Teapot: ×2 bond for ${paid}, then the ordinary rate`
            : "Stargazer's Teapot: ×2 bond";
          const teapotImg = DOMFactory.createDeferredImg("bond-result-ce-img", {
            alt: "Stargazer's Teapot",
            title: teapotTitle,
          });
          DOMFactory.addSimpleFallback(teapotImg, "bond-result-ce-fallback", "×2");
          badgeQueue.push({ img: teapotImg, src: "icons/teapot.webp" });
          ceImgGrid.appendChild(teapotImg);
        }
        card.appendChild(ceImgGrid);
      }

      // Bond breakdown: base(+total bonus)
      const bondInfo = DOMFactory.el("div", "bond-result-bond-info");
      bondInfo.textContent =
        bonus > 0 ? `${bondPerRun.toLocaleString()}(+${bonus.toLocaleString()})` : `${bondPerRun.toLocaleString()}`;
      card.appendChild(bondInfo);

      // Runs count — the plain number, or one line per stretch of bond levels when the plan crosses more than one
      const runsEl = DOMFactory.el("div", "bond-result-runs");
      runsEl.textContent = `${runs} ${runs === 1 ? "run" : "runs"}`;
      card.appendChild(runsEl);

      if (apPerRun > 0 && runs > 0) card.appendChild(buildCardAp(runs));

      /* Each block names only the levels its own runs actually cleared. Runs that died inside a level
         — the last teapot spent on a stretch it never finished — belong to no row here: the servant is
         still on that level, and the continuation block below owns it. A split plan prints its rows even
         for one cleared level; an unsplit one keeps the old rule of naming the stretch only when it
         crosses more than one level. */
      const phasePlan = afterTeapot ? sr.offPlan : sr.bondPlan;
      const phaseRows = phasePlan.rows;
      if (phaseRows.length > 0 && (sr.teapotOut || phasePlan.spansLevels)) {
        const levelList = DOMFactory.el("div", "bond-result-levels");
        phaseRows.forEach((row) => {
          const label = DOMFactory.el("div", "bond-result-level-label");
          label.textContent = `Bond Lv.${row.from}->${row.to}`;
          const rowRuns = DOMFactory.el("div", "bond-result-level-runs");
          rowRuns.textContent = `${row.runs} ${row.runs === 1 ? "run" : "runs"}`;
          levelList.appendChild(label);
          levelList.appendChild(rowRuns);
        });
        card.appendChild(levelList);
      }

      return card;
    };

    /* The status chip that sits between the two blocks once the teapots run out. */
    const buildTeapotExhaust = () => {
      const row = DOMFactory.el("div", "bond-teapot-exhaust");
      const badge = DOMFactory.el("div", "bond-teapot-badge");
      const label = DOMFactory.el("span", null);
      label.textContent = "Out of Stargazer's Teapot";
      // The name is already in the label, so the picture is decoration and stays out of the chip's name.
      const img = DOMFactory.el("img", null, {
        src: "icons/teapot.webp",
        alt: "",
        width: "142",
        height: "155",
      });
      img.onerror = () => {
        img.style.display = "none";
      };
      badge.append(label, img);
      row.appendChild(badge);
      return row;
    };

    /* The count rides on the fruit's own picture, so a broken icon never costs the number: only the
       image hides on error, and the overlay stays. The alt has to name the item now, since no text
       line on the card does. */
    const buildCardFruit = (fruitCount) => {
      const row = DOMFactory.el("div", "bond-result-fruit");
      const img = DOMFactory.el("img", "bond-result-fruit-img", {
        src: "icons/100_bordered.webp",
        alt: "Golden Fruit",
      });
      img.onerror = () => {
        img.style.display = "none";
      };
      const count = DOMFactory.el("span", "bond-result-fruit-count");
      count.textContent = `×${fruitCount.toLocaleString()}`;
      row.appendChild(img);
      row.appendChild(count);
      return row;
    };

    /* One card's own AP bill: the runs this segment of this servant's bond still needs. There is no
       party-wide total any more — it priced the longest stretch rather than the sum of these cards, so
       the max-runs card's own line already said the same number. */
    const buildCardAp = (runs) => {
      const cardAp = runs * apPerRun;
      const apEl = DOMFactory.el("div", "bond-result-ap");
      apEl.textContent = `${cardAp.toLocaleString()} AP`;
      const lines = document.createDocumentFragment();
      lines.appendChild(apEl);
      lines.appendChild(buildCardFruit(Quest.goldenFruit(cardAp, this.state.maxAp)));
      return lines;
    };

    const boostedGrid = DOMFactory.el("div", "bond-result-servant-grid");
    slotResults.forEach((sr) => boostedGrid.appendChild(buildCard(sr)));
    const frag = document.createDocumentFragment();
    frag.appendChild(boostedGrid);

    if (slotResults.some((sr) => sr.teapotOut)) {
      frag.appendChild(buildTeapotExhaust());
      const rest = slotResults.filter((sr) => sr.teapotOffRuns > 0);
      if (rest.length > 0) {
        const plainGrid = DOMFactory.el("div", "bond-result-servant-grid");
        rest.forEach((sr) => plainGrid.appendChild(buildCard(sr, true)));
        frag.appendChild(plainGrid);
      }
    }

    container.replaceChildren(frag);
    this._resultImageLoader ||= createProgressiveLoader(6);
    this._resultImageLoader.start([...portraitQueue, ...badgeQueue]);

    const results = document.getElementById("bondResults");
    results.classList.add("visible");

    setTimeout(() => {
      results.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
  },
};
