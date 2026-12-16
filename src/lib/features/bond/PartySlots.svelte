<script lang="ts">
  import { bondState, type BondSlot } from "#stores/bond.svelte";
  import { ServantData, getLocaleVersion } from "#stores/data.svelte";
  import { CEById, getCeLocaleVersion } from "#stores/ce-data.svelte";
  import { assetUrl } from "#core/asset-url";
  import { BOND_CONSTANTS } from "#core/constants";
  import { SlotCEs, Validator } from "#core/domain";
  import { tr } from "#stores/app.svelte";

  const FRONTLINE_SIZE = BOND_CONSTANTS.FRONTLINE_SIZE;

  /* Servant and essence names are localized in place on the store objects, so keying the slots on the
     locale generation makes an EN<->TH switch repaint them (the legacy rebuilt the whole grid). */
  const localeTick = $derived(getLocaleVersion() + getCeLocaleVersion());

  let gridEl = $state<HTMLElement | null>(null);
  let failedIds = $state<string[]>([]);
  let dragIndex = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);

  function markFailed(key: string) {
    if (!failedIds.includes(key)) failedIds = [...failedIds, key];
  }

  function range(from: number, to: number): number[] {
    const out: number[] = [];
    for (let v = from; v <= to; v++) out.push(v);
    return out;
  }

  /* The required-bond field is uncontrolled while typing: rewriting `value` on every keystroke would
     fight an over-cap or leading-zero entry. External changes (servant / level) re-sync it when the
     field is not focused. */
  function bondNeededSync(node: HTMLInputElement, value: number) {
    const sync = (val: number) => {
      if (document.activeElement === node) return;
      const next = String(val || 0);
      if (node.value !== next) node.value = next;
    };
    sync(value);
    return { update: sync };
  }

  /* One CE position's chip data: a grouped pick shows its option's own name and picture, an id that no
     longer resolves still gets a chip (the id as its text) so the player can always remove it. */
  function chipInfo(slot: BondSlot, position: number) {
    const entry = slot.ces[position];
    if (!entry) return null;
    const grouped = typeof entry === "object";
    const ce = CEById.get(grouped ? entry.groupId : (entry as string));
    const option = grouped && ce && ce.options ? ce.options.find((o: any) => o.id === entry.optionId) : null;
    const name = grouped ? (option ? option.name : ce ? ce.name : entry.groupId) : ce ? ce.name : entry;
    const image = grouped ? (option ? option.image : ce ? ce.image : null) : ce ? ce.image : null;
    const idText = grouped ? entry.groupId : (entry as string);
    const title = ce ? `${name} · ${bondState._ceBonusText(ce, entry, slot.type === "support")}` : String(name);
    return { name, image, idText, title };
  }

  /* Drag a filled slot onto another to swap the two servants: touch needs a 300ms hold, a mouse starts
     on the first >8px move. Mouse and touch share the handlers; every document listener is removed when
     the drag ends or the grid unmounts. */
  $effect(() => {
    const grid = gridEl;
    if (!grid) return;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let dragging = false;
    let fromIndex: number | null = null;
    let startX = 0;
    let startY = 0;

    const clearDoc = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("mouseup", onEnd);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
    /* The slot under the pointer. Under `html { zoom }` elementFromPoint can miss the slot, so the
       fallback matches the pointer against every slot's rect. */
    const slotAt = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y);
      const hit = el ? el.closest<HTMLElement>(".servant-slot") : null;
      if (hit) return hit;
      for (const candidate of grid.querySelectorAll<HTMLElement>(".servant-slot")) {
        const rect = candidate.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return candidate;
      }
      return null;
    };
    const onMove = (e: MouseEvent | TouchEvent) => {
      const touch = "touches" in e ? e.touches[0] : e;
      if (!touch) return;
      if (!dragging) {
        if (Math.hypot(touch.clientX - startX, touch.clientY - startY) <= 8) return;
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        /* A touch that moves before the hold is a scroll, so the drag never starts; a mouse has no
           scroll gesture to protect, so the move itself starts the drag. */
        if (e.type === "touchmove") return;
        dragging = true;
        dragIndex = fromIndex;
      }
      e.preventDefault();
      const slot = slotAt(touch.clientX, touch.clientY);
      const idx = slot && slot.dataset.slotIndex !== undefined ? parseInt(slot.dataset.slotIndex) : NaN;
      dragOverIndex = !isNaN(idx) && idx !== fromIndex ? idx : null;
    };
    const onEnd = () => {
      if (holdTimer) clearTimeout(holdTimer);
      clearDoc();
      const wasDragging = dragging;
      if (wasDragging && fromIndex !== null && dragOverIndex !== null && dragOverIndex !== fromIndex) {
        bondState.swapSlots(fromIndex, dragOverIndex);
      }
      dragging = false;
      fromIndex = null;
      dragIndex = null;
      dragOverIndex = null;
      if (wasDragging) {
        /* The mouseup that drops a slot also fires a click on whatever sits under it, which would
           open the picker; swallow exactly that one trailing click. */
        const swallow = (ev: Event) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        document.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => document.removeEventListener("click", swallow, { capture: true }), 0);
      }
    };
    const onStart = (e: MouseEvent | TouchEvent) => {
      /* Only the primary button starts a drag; a right/middle click must fall through untouched. */
      if ("button" in e && e.button !== 0) return;
      const target = e.target as Element;
      if (target.closest("button, .ce-chip, input, select, option, label")) return;
      const slot = target.closest<HTMLElement>(".servant-slot:not(.servant-add-slot)");
      if (!slot || slot.dataset.slotIndex === undefined) return;
      const index = parseInt(slot.dataset.slotIndex);
      if (isNaN(index)) return;
      if (e.type === "mousedown") e.preventDefault();
      const touch = "touches" in e ? e.touches[0] : e;
      startX = touch.clientX;
      startY = touch.clientY;
      fromIndex = index;
      dragging = false;
      dragOverIndex = null;
      document.addEventListener("mousemove", onMove);
      document.addEventListener("touchmove", onMove, { passive: false });
      document.addEventListener("mouseup", onEnd);
      document.addEventListener("touchend", onEnd);
      document.addEventListener("touchcancel", onEnd);
      holdTimer = setTimeout(() => {
        dragging = true;
        dragIndex = index;
      }, 300);
    };

    grid.addEventListener("mousedown", onStart);
    grid.addEventListener("touchstart", onStart, { passive: false });
    return () => {
      if (holdTimer) clearTimeout(holdTimer);
      clearDoc();
      grid.removeEventListener("mousedown", onStart);
      grid.removeEventListener("touchstart", onStart);
    };
  });
</script>

<div class="servant-grid grid" id="servantGrid" data-hydrated={bondState.hydrated ? "1" : undefined} bind:this={gridEl}>
  <div class="bond-group-label bond-group-label--frontline" data-i18n="bond.startingMember">
    {tr("bond.startingMember")}
  </div>
  {#each bondState.slots as slot, i (i + ":" + localeTick)}
    {#if i === FRONTLINE_SIZE}
      <div class="bond-group-label bond-group-label--backline" data-i18n="bond.subMember">
        {tr("bond.subMember")}
      </div>
    {/if}

    {#if slot.servantId}
      {@const servant = ServantData.getServant(slot.servantId)}
      {@const ascension = ServantData.getDefaultAscension(slot.servantId, slot.ascension)}
      {@const isFrontline = i < FRONTLINE_SIZE}
      {@const slotType = slot.type || "normal"}
      {@const isSupport = slotType === "support"}
      {@const isBondHidden = isSupport || !!slot.maxBond}
      {@const growth = ServantData.getBondGrowth(slot.servantId)}
      {@const maxLevel = growth ? growth.length - 1 : BOND_CONSTANTS.MAX_BOND_LEVEL - 1}
      {@const currentLevel = Math.min(Math.round(Validator.clamp(slot.bondLevel, 0, maxLevel)), maxLevel)}
      {@const targetLevel = Math.round(Validator.clamp(slot.targetLevel, currentLevel + 1, maxLevel + 1))}
      {@const hasBond15Badge = slotType === "normal" && !!slot.bond15}
      <div
        class="servant-slot"
        class:servant-slot--frontline={isFrontline}
        class:servant-slot--backline={!isFrontline}
        class:dragging={dragIndex === i}
        class:drag-over={dragOverIndex === i}
        data-slot-index={i}
      >
        {#if isFrontline || hasBond15Badge}
          <div class="servant-slot-frontline-badge">
            {#if isFrontline}
              <div class="servant-slot-badge-item">
                <img
                  src={assetUrl("icons/bond_icon.webp")}
                  alt={isSupport ? tr("bond.supportBadgeAlt") : tr("bond.frontlineBadgeAlt")}
                  title={isSupport ? tr("bond.frontlineSupportTitle") : tr("bond.frontlineSelfTitle")}
                  draggable="false"
                />
                <div class="servant-slot-badge-overlay">
                  {#if isSupport}
                    <span class="servant-slot-badge-scope" data-i18n="bond.classAll">{tr("bond.classAll")}</span>
                  {/if}
                  <span class="servant-slot-badge-percent" class:servant-slot-badge-percent--single={!isSupport}>
                    {isSupport ? "+4%" : "+20%"}
                  </span>
                </div>
              </div>
            {/if}
            {#if hasBond15Badge}
              <div class="servant-slot-badge-item">
                <img
                  src={assetUrl("icons/bond_icon.webp")}
                  alt={tr("bond.bond15BadgeAlt")}
                  title={tr("bond.bond15Title")}
                  draggable="false"
                />
                <div class="servant-slot-badge-overlay">
                  <span class="servant-slot-badge-scope" data-i18n="bond.classAll">{tr("bond.classAll")}</span>
                  <span class="servant-slot-badge-percent">+25%</span>
                </div>
              </div>
            {/if}
          </div>
        {/if}

        <div
          class="servant-slot-select-btn"
          role="button"
          tabindex="0"
          aria-label={servant ? tr("bond.changeNamed", { name: servant.name }) : tr("bond.changeServant")}
          onclick={() => bondState.openServantPicker(i)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              bondState.openServantPicker(i);
            }
          }}
        >
          {#if servant}
            {#if failedIds.includes(`${slot.servantId}:${ascension || "000"}`)}
              <div class="servant-slot-portrait-fallback">{servant.id}</div>
            {:else if servant.altImage && !servant.hasAscensions}
              <div class="servant-swap-wrap">
                <img
                  class="servant-slot-portrait servant-swap-a"
                  src={assetUrl(ServantData.getImageForAscension(servant.id, ascension))}
                  alt={servant.name}
                  draggable="false"
                  loading="lazy"
                  decoding="async"
                  onerror={() => markFailed(`${slot.servantId}:${ascension || "000"}`)}
                />
                <img
                  class="servant-slot-portrait servant-swap-b"
                  src={assetUrl(servant.altImage)}
                  alt={servant.name}
                  aria-hidden="true"
                  draggable="false"
                  loading="lazy"
                  decoding="async"
                />
              </div>
            {:else}
              <img
                class="servant-slot-portrait"
                src={assetUrl(ServantData.getImageForAscension(servant.id, ascension))}
                alt={servant.name}
                draggable="false"
                loading="lazy"
                decoding="async"
                onerror={() => markFailed(`${slot.servantId}:${ascension || "000"}`)}
              />
            {/if}
          {:else}
            <div class="servant-slot-portrait-fallback">{slot.servantId}</div>
          {/if}
        </div>

        <button
          class="servant-remove-btn"
          type="button"
          title={tr("bond.removeServant")}
          aria-label={tr("bond.removeServant")}
          onclick={() => bondState.clearSlot(i)}
        >
          ✕
        </button>

        <div class="servant-slot-info">
          <div class="servant-slot-name" class:servant-swap-name={!!servant?.altName}>
            {#if servant?.altName}
              <span class="servant-swap-a">{ServantData.getAscensionName(slot.servantId, slot.ascension)}</span>
              <span class="servant-swap-b" aria-hidden="true">{servant.altName}</span>
            {:else}
              {servant ? ServantData.getAscensionName(slot.servantId, slot.ascension) : slot.servantId}
            {/if}
          </div>

          <div class="input-row">
            <select
              class="select-field"
              id={`slotType_${i}`}
              value={slotType}
              onchange={(e) => bondState.setSlotType(i, e.currentTarget.value)}
            >
              <option value="normal" data-i18n="bond.normalServant">{tr("bond.normalServant")}</option>
              <option value="support" data-i18n="bond.supportServant">{tr("bond.supportServant")}</option>
            </select>
          </div>

          {#if !isSupport}
            <div class="bond-checkbox-row">
              <label class="bond-checkbox-label">
                <input
                  class="bond-checkbox"
                  type="checkbox"
                  id={`slotMaxBond_${i}`}
                  checked={slot.maxBond}
                  onchange={(e) => bondState.setSlotMaxBond(i, e.currentTarget.checked)}
                />
                <span data-i18n="bond.maxBond">{tr("bond.maxBond")}</span>
              </label>
              <label class="bond-checkbox-label">
                <input
                  class="bond-checkbox"
                  type="checkbox"
                  id={`slotBond15_${i}`}
                  checked={slot.bond15}
                  onchange={(e) => bondState.setSlotBond15(i, e.currentTarget.checked)}
                />
                <span data-i18n="bond.bond15">{tr("bond.bond15")}</span>
              </label>
            </div>
          {/if}

          {#if !isBondHidden}
            <div class="bond-level-row">
              <div class="bond-input-box">
                <label class="bond-input-box-label" for={`slotBondLv_${i}`} data-i18n="bond.currentLv">
                  {tr("bond.currentLv")}
                </label>
                <select
                  class="bond-input-box-field bond-level-select"
                  id={`slotBondLv_${i}`}
                  value={currentLevel}
                  onchange={(e) => bondState.setSlotBondLevel(i, e.currentTarget.value)}
                >
                  {#each range(0, maxLevel) as lv (lv)}
                    <option value={lv}>{lv}</option>
                  {/each}
                </select>
              </div>
              <div class="bond-input-box">
                <label class="bond-input-box-label" for={`slotBondTgt_${i}`} data-i18n="bond.targetLv">
                  {tr("bond.targetLv")}
                </label>
                <select
                  class="bond-input-box-field bond-level-select"
                  id={`slotBondTgt_${i}`}
                  value={targetLevel}
                  onchange={(e) => bondState.setSlotTargetLevel(i, e.currentTarget.value)}
                >
                  {#each range(currentLevel + 1, maxLevel + 1) as lv (lv)}
                    <option value={lv}>{lv}</option>
                  {/each}
                </select>
              </div>
            </div>

            <div class="bond-input-box">
              <label class="bond-input-box-label" for={`slotBond_${i}`} data-i18n="bond.nextLvRequired">
                {tr("bond.nextLvRequired")}
              </label>
              <input
                class="bond-input-box-field"
                type="number"
                id={`slotBond_${i}`}
                min="0"
                max={BOND_CONSTANTS.MAX_BOND_NEEDED}
                use:bondNeededSync={slot.bondNeeded || 0}
                oninput={(e) => bondState.setSlotBondNeeded(i, e.currentTarget.value)}
                onchange={(e) => {
                  bondState.setSlotBondNeeded(i, e.currentTarget.value, true);
                  e.currentTarget.value = String(bondState.slots[i].bondNeeded || 0);
                }}
              />
            </div>
          {/if}

          <div class="slot-ce-block">
            <label
              class="bond-input-box-label"
              for={bondState.questMain === "gd" ? `slotGrand_${i}` : undefined}
              data-i18n="bond.craftEssence"
            >
              {tr("bond.craftEssence")}
            </label>
            {#if bondState.questMain === "gd"}
              <div class="bond-checkbox-row">
                <label class="bond-checkbox-label">
                  <input
                    class="bond-checkbox"
                    type="checkbox"
                    id={`slotGrand_${i}`}
                    checked={slot.grand}
                    onchange={(e) => bondState.setSlotGrand(i, e.currentTarget.checked)}
                  />
                  <span data-i18n="bond.grandServant">{tr("bond.grandServant")}</span>
                </label>
              </div>
            {/if}
            <div class="slot-ce-strip">
              {#each range(0, SlotCEs.capacity(slot) - 1) as position (position)}
                {@const chip = chipInfo(slot, position)}
                {#if !chip}
                  <div
                    class="ce-chip ce-chip--add"
                    role="button"
                    tabindex="0"
                    aria-label={tr("bond.addCeAria")}
                    title={tr("bond.addCeAria")}
                    onclick={() => bondState.openCePicker(i, position)}
                    onkeydown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        bondState.openCePicker(i, position);
                      }
                    }}
                  >
                    +
                  </div>
                {:else}
                  <div
                    class="ce-chip"
                    role="button"
                    tabindex="0"
                    aria-label={tr("bond.changeNamed", { name: chip.name })}
                    title={chip.title}
                    onclick={() => bondState.openCePicker(i, position)}
                    onkeydown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        bondState.openCePicker(i, position);
                      }
                    }}
                  >
                    {#if chip.image && !failedIds.includes(chip.image)}
                      {@const chipImg = chip.image}
                      <img
                        class="ce-chip-img"
                        src={assetUrl(chipImg)}
                        alt={chip.name}
                        loading="lazy"
                        decoding="async"
                        onerror={() => markFailed(chipImg)}
                      />
                    {:else}
                      <div class="ce-chip-fallback">{chip.idText}</div>
                    {/if}
                    <button
                      class="ce-chip-x"
                      type="button"
                      title={tr("bond.removeCeAria")}
                      aria-label={tr("ceFilter.removeAria", { name: chip.name })}
                      onclick={(e) => {
                        e.stopPropagation();
                        bondState.removeSlotCE(i, position);
                      }}
                    >
                      ✕
                    </button>
                  </div>
                {/if}
              {/each}
            </div>
          </div>
        </div>
      </div>
    {:else}
      {@const isFrontline = i < FRONTLINE_SIZE}
      <div
        class="servant-slot servant-add-slot"
        class:servant-slot--frontline={isFrontline}
        class:servant-slot--backline={!isFrontline}
        class:drag-over={dragOverIndex === i}
        data-slot-index={i}
        role="button"
        tabindex="0"
        onclick={() => bondState.openServantPicker(i)}
        onkeydown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            bondState.openServantPicker(i);
          }
        }}
      >
        <div class="servant-slot-portrait-fallback">+</div>
        <div>
          <div class="servant-slot-name" data-i18n="bond.addServant">{tr("bond.addServant")}</div>
        </div>
      </div>
    {/if}
  {/each}
</div>
