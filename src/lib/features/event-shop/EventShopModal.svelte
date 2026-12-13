<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import { assetUrl } from "#core/asset-url";
  import { IMAGE_VERSION } from "#core/constants";
  import { EventShop } from "#core/domain";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import { tr } from "#stores/app.svelte";

  /* The currency shop-items draft editor. The player edits a throwaway draft of ONE currency's rows
     and nothing is published until OK commits it whole through `applyRequires`; Cancel, the ✕ and
     Escape all discard. The inputs hold the player's raw keystrokes (`values`) while the clamped
     draft drives the subtotal and the active row, so no keystroke is clobbered mid-typing — the
     legacy "patch the touched row in place" behaviour, expressed as two views of one state. */
  const open = $derived(eventPlannerState.shopModalCurrencyId !== null);
  const currency = $derived(
    (eventPlannerState.currenciesForActive() || []).find(
      (c: any) => String(c.id) === String(eventPlannerState.shopModalCurrencyId),
    ) || null,
  );
  const items = $derived<any[]>(
    eventPlannerState.shopModalCurrencyId === null
      ? []
      : eventPlannerState.itemsFor(eventPlannerState.shopModalCurrencyId),
  );
  const title = $derived(currency ? `${currency.name} \u2014 ${tr("eventShop.shopItemsBtn")}` : "");

  /* Raw input text per item id; the draft is always re-derived from it through `clampRequire`. */
  let values = $state<Record<string, string>>({});
  let seededFor = $state<string | null>(null);
  let failedIds = $state<string[]>([]);

  /* Seed the draft from the plan's requires the moment a currency opens (before the first paint, so
     the rows never flash their zero state), and drop it on close. */
  $effect.pre(() => {
    const cid = eventPlannerState.shopModalCurrencyId;
    if (cid === null) {
      seededFor = null;
      return;
    }
    if (cid === seededFor) return;
    seededFor = cid;
    const requires = eventPlannerState.activePlan().requires || {};
    const next: Record<string, string> = {};
    for (const item of eventPlannerState.itemsFor(cid)) next[String(item.id)] = String(requires[String(item.id)] || 0);
    values = next;
  });

  function draftOf(item: any): number {
    return EventShop.clampRequire(item, values[String(item.id)] ?? 0);
  }

  function fmt(value: any): string {
    return Number(value).toLocaleString("en-US");
  }

  function metaText(item: any): string {
    const parts = [`${currency?.name ?? ""} \u00d7${fmt(item.cost.amount)}`];
    parts.push(item.limitNum > 0 ? tr("eventShop.limitN", { n: fmt(item.limitNum) }) : tr("eventShop.unlimited"));
    if (item.setNum > 1) parts.push(`\u00d7${fmt(item.setNum)} per buy`);
    return parts.join(" \u00b7 ");
  }

  function setValue(item: any, raw: any) {
    values = { ...values, [String(item.id)]: String(raw) };
  }

  function step(item: any, delta: number) {
    setValue(item, draftOf(item) + delta);
  }

  function zeroDraft() {
    const next: Record<string, string> = {};
    for (const item of items) next[String(item.id)] = "0";
    values = next;
  }

  function selectAll() {
    const cleared = EventShop.clearRequires(items);
    const next: Record<string, string> = {};
    for (const item of items) next[String(item.id)] = String(cleared[String(item.id)] || 0);
    values = next;
  }

  function commit() {
    const draft: Record<string, number> = {};
    for (const item of items) draft[String(item.id)] = draftOf(item);
    eventPlannerState.applyRequires(draft);
    eventPlannerState.closeShopModal();
  }

  function close() {
    eventPlannerState.closeShopModal();
  }

  function markFailed(id: string) {
    if (!failedIds.includes(id)) failedIds = [...failedIds, id];
  }
</script>

<Modal {open} id="eventShopModal" labelledBy="eventShopModalTitle" onClose={close}>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id="eventShopModalTitle">{title}</span>
    <button
      class="servant-modal-close"
      id="eventShopModalClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={close}
    >
      &#10005;
    </button>
  </div>
  <div class="cefilter-modal-body eshop-modal-list" id="eventShopModalList">
    {#if items.length === 0}
      <div class="ceoverlap-empty" data-i18n="eventShop.noShopItems">{tr("eventShop.noShopItems")}</div>
    {:else}
      {#each items as item (item.id)}
        {@const value = draftOf(item)}
        <div class="eshop-item" class:eshop-item--active={value > 0} data-item-id={String(item.id)}>
          <div class="eshop-item-icon-wrap">
            {#if !item.icon || failedIds.includes(String(item.id))}
              <div class="eshop-item-icon-fallback" title={item.name} aria-label={item.name}>{String(item.id)}</div>
            {:else}
              <img
                class="eshop-item-icon"
                src={assetUrl(item.icon) + "?v=" + IMAGE_VERSION}
                alt={item.name}
                loading="lazy"
                decoding="async"
                onerror={() => markFailed(String(item.id))}
              />
            {/if}
          </div>
          <div class="eshop-item-info">
            <div class="eshop-item-name" title={item.name}>{item.name}</div>
            <div class="eshop-item-meta">{metaText(item)}</div>
          </div>
          <div class="eshop-item-stepper">
            <button
              class="eshop-step-btn"
              type="button"
              data-step="-1"
              data-item-id={String(item.id)}
              aria-label={tr("eventShop.decreaseAria", { name: item.name })}
              onclick={() => step(item, -1)}
            >
              &minus;
            </button>
            <input
              class="eshop-require-input"
              type="number"
              name={`eshop-item-${item.id}-req`}
              min="0"
              max={String(EventShop.maxRequire(item))}
              step="1"
              data-item-id={String(item.id)}
              aria-label={`${item.name} require`}
              inputmode="numeric"
              value={values[String(item.id)] ?? "0"}
              oninput={(e) => setValue(item, e.currentTarget.value)}
            />
            <button
              class="eshop-step-btn"
              type="button"
              data-step="1"
              data-item-id={String(item.id)}
              aria-label={tr("eventShop.increaseAria", { name: item.name })}
              onclick={() => step(item, 1)}
            >
              +
            </button>
          </div>
          <div class="eshop-item-total">{fmt(EventShop.rowCost(item, value))}</div>
        </div>
      {/each}
    {/if}
  </div>
  <div class="cefilter-modal-footer">
    <div class="cefilter-modal-footer-left">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="eventShopModalDefaultBtn"
        data-i18n="filter.default"
        disabled={items.length === 0}
        onclick={zeroDraft}
      >
        {tr("filter.default")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn"
        id="eventShopModalSelectAllBtn"
        data-i18n="filter.selectAll"
        disabled={items.length === 0}
        onclick={selectAll}
      >
        {tr("filter.selectAll")}
      </button>
    </div>
    <div class="cefilter-modal-footer-right">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="eventShopModalCancelBtn"
        data-i18n="filter.cancel"
        onclick={close}
      >
        {tr("filter.cancel")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn cefilter-footer-btn--primary"
        id="eventShopModalOkBtn"
        data-i18n="filter.ok"
        onclick={commit}
      >
        {tr("filter.ok")}
      </button>
    </div>
  </div>
</Modal>
