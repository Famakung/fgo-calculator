<script lang="ts">
  import { IMAGE_VERSION } from "#core/constants";
  import { assetUrl } from "#core/asset-url";
  import { tr } from "#stores/app.svelte";
  import { EMPTY_EFFECTS_FALLBACK } from "#core/servant-info/formatters";
  import EffectsList from "./EffectsList.svelte";
  import { attachSlotCapture, type CaptureCtx } from "./capture";

  const { bondCEs, svt, displayName }: { bondCEs: any[]; svt: any; displayName: string } = $props();

  const ces = $derived((Array.isArray(bondCEs) ? bondCEs : [bondCEs]).filter((ce) => ce && ce.id));
  const names = $derived(ces.map((ce) => ce.name).filter(Boolean));
  const titleText = $derived(tr("servantInfo.modal.bondCeTitle", { names: names.join(" / ") }));

  /* Live getters, like `ServantDetailModal`: `preserveOpen` can swap `svt` under a mounted card. */
  const captureCtx = {
    get svt() {
      return svt;
    },
    get displayName() {
      return displayName;
    },
    servantForms: null,
    activeFormIndex: 0,
    activeSgEntry: null,
  } as CaptureCtx;

  let cardEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const el = cardEl;
    if (!el) return;
    return attachSlotCapture(el, { type: "bondCE" }, captureCtx);
  });
</script>

<div class="f-section-box" bind:this={cardEl}>
  <div class="f-section-header">
    <span class="f-section-title"><span class="f-title-text">{titleText}</span></span>
  </div>
  {#each ces as ce (ce.id)}
    <div class="f-section-separator" aria-hidden="true"></div>
    <div class="f-bond-ce-body">
      {#if ce.altId}
        <div class="servant-swap-wrap">
          <img
            class="servant-info-portrait servant-swap-a"
            src={assetUrl(`craft_essences/${ce.id}.webp?v=${IMAGE_VERSION}`)}
            alt={tr("servantInfo.modal.bondCeAlt", { name: ce.name })}
            loading="lazy"
            decoding="async"
          />
          <img
            class="servant-info-portrait servant-swap-b"
            src={assetUrl(`craft_essences/${ce.altId}.webp?v=${IMAGE_VERSION}`)}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
          />
        </div>
      {:else}
        <img
          class="servant-info-portrait"
          src={assetUrl(`craft_essences/${ce.id}.webp?v=${IMAGE_VERSION}`)}
          alt={tr("servantInfo.modal.bondCeAlt", { name: ce.name })}
          loading="lazy"
          decoding="async"
          onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)}
        />
      {/if}
      <div class="f-bond-ce-effects">
        <EffectsList effects={ce.effects || []} emptyText={EMPTY_EFFECTS_FALLBACK.bondCE} />
      </div>
    </div>
  {/each}
</div>
