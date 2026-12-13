<script lang="ts">
  import { EventShop } from "#core/domain";
  import CurrencyIcon from "./CurrencyIcon.svelte";
  import { tr } from "#stores/app.svelte";

  /* What one quest pays per run for one currency: [art+num] {dropExpected*100}%  {amount} / run —
     default base community rates from Atlas Academy submissions, with the stack count overlaid on
     the icon and the bonus-free base rate per run. A missing drop (no community data for that quest
     and currency) reads as a dash, so the card keeps its shape either way. */
  const { currency, drop }: { currency: any; drop: any } = $props();

  const DROP_PCT_FORMAT = { maximumFractionDigits: 1 };
  const PER_RUN_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 };

  const pct = $derived((Number(drop?.dropExpected || 0) * 100).toLocaleString("en-US", DROP_PCT_FORMAT));
  const perRun = $derived(EventShop.dropPerRun(drop, 0).toLocaleString("en-US", PER_RUN_FORMAT));
</script>

{#if !drop}
  <div class="farm-stat">—</div>
{:else}
  <div
    class="drop-line"
    data-drop-line="currency"
    data-currency-id={String(currency.id)}
    data-drop-expected={String(drop.dropExpected)}
    data-num={String(drop.num)}
  >
    <span class="mini-icon">
      <CurrencyIcon {currency} tier={currency.background} />
      {#if drop.num !== undefined && drop.num !== null}
        <span class="drop-icon-count">{drop.num}</span>
      {/if}
    </span>
    <span class="drop-material">{pct}%</span>
    <span class="drop-value">{tr("eventShop.perRun", { rate: perRun })}</span>
  </div>
{/if}
