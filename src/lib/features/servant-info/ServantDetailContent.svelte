<script lang="ts">
  import { tr } from "#stores/app.svelte";
  import { modalStack } from "#stores/modal-stack.svelte";
  import { servantInfoState as st } from "#stores/servant-info.svelte";
  import { ServantData } from "#stores/data.svelte";
  import { ServantSort } from "#core/servant-filters";
  import { normalizeProfileForms, resolveServantFormsList } from "./detail-view";
  import DetailHero from "./DetailHero.svelte";
  import SaintGraphCard from "./SaintGraphCard.svelte";
  import ProfileCard from "./ProfileCard.svelte";
  import BondCeCard from "./BondCeCard.svelte";
  import SlotCard from "./SlotCard.svelte";
  import { closeCaptureMenu, setCaptureStatusEl, type CaptureCtx } from "./capture";

  const { displayName, bodyEl }: { displayName: string; bodyEl: HTMLElement | null } = $props();

  const svt = $derived(st.detailData);
  const baseServant = $derived(st.detailServant);

  /* Profile shape: an Ascension profile and a Servant-Form profile render their tabs differently, and
     the same split decides the shared form list the hero, slots and Saint Graph follow. */
  const formsInfo = $derived.by(() => {
    const data = svt;
    if (!data) return null;
    const formatted = data.formatted || {};
    const formConfig = formatted.formConfig || data.formConfig || null;
    const formsToUse = normalizeProfileForms(data, formatted.profile);
    const isAscensionProfile = formsToUse.some(
      (f) =>
        /^(1st|2nd|3rd|4th|final|ascension\s+\d)/i.test(f.label || "") &&
        !/spiritron\s+dress|all\s+ascension/i.test(f.label),
    );
    const isServantFormProfile = !isAscensionProfile && formsToUse.length > 1;
    return {
      isAscensionProfile,
      isServantFormProfile,
      forms: resolveServantFormsList(formConfig, formsToUse, isServantFormProfile, formatted.slots),
    };
  });

  $effect(() => {
    st.servantForms = formsInfo ? formsInfo.forms : null;
  });

  /* Fresh slot copies per load, mirroring the legacy `{...rawSlot, activeTierByForm: {}, activeTier: 0}`. */
  const slots = $derived.by(() => {
    const data = svt;
    const raw = data && data.formatted && Array.isArray(data.formatted.slots) ? data.formatted.slots : [];
    return raw.map((slot: any) => ({ ...slot, activeTierByForm: {}, activeTier: 0 }));
  });

  const fallbackSvt = $derived.by(() => {
    const base = baseServant;
    if (!base) return null;
    return {
      id: base.id,
      collectionNo: base.collectionNo,
      name: base.name,
      originalName: "",
      className: "",
      rarity: ServantSort.rarity(ServantData.getAllTraits(base.id)),
    };
  });

  /* A live capture context: the getters read the store at export time so a form/ascension picked
     after the menu was attached is still honoured, while a spread of it (detached capture) snapshots. */
  const captureCtx = {
    get svt() {
      return svt;
    },
    get servantForms() {
      return st.servantForms;
    },
    get activeFormIndex() {
      return st.activeFormIndex;
    },
    get activeSgEntry() {
      return st.activeSgEntry;
    },
    get activeAscensionStage() {
      return st.activeAscensionStage;
    },
    get displayName() {
      return displayName;
    },
  } as CaptureCtx;

  let statusEl = $state<HTMLElement | null>(null);
  $effect(() => {
    setCaptureStatusEl(statusEl);
    return () => {
      closeCaptureMenu();
      setCaptureStatusEl(null);
    };
  });

  /* The locale reload sets `preserveScrollTop` before the new payload lands, so wait until `svt`
     actually points at the re-fetched data before scrolling back. */
  let lastSvtBeforeReload: any = null;
  $effect(() => {
    const current = svt;
    if (st.preserveScrollTop === null || !bodyEl) {
      lastSvtBeforeReload = current;
      return;
    }
    if (current === lastSvtBeforeReload) return;
    const top = st.preserveScrollTop;
    st.preserveScrollTop = null;
    bodyEl.scrollTop = top;
    lastSvtBeforeReload = current;
  });

  /* Arrow keys walk the Saint Graph, but only while this modal is the top of the focus stack. */
  $effect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (!modalStack.isTop("servantInfoModal")) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (document.querySelector(".f-capture-menu")) return;
      e.preventDefault();
      st.sgStep?.(e.key === "ArrowLeft" ? -1 : 1);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
</script>

{#if st.detailError || !svt}
  {#if fallbackSvt}
    <DetailHero svt={fallbackSvt} {baseServant} />
  {/if}
  <div class="servant-info-empty">{tr("servantInfo.fallbackEmpty")}</div>
{:else}
  <DetailHero {svt} {baseServant} />
  <div class="servant-info-cards">
    {#if Array.isArray(svt.saintGraphs) && svt.saintGraphs.length > 0}
      <SaintGraphCard {svt} />
    {/if}
    <ProfileCard
      {svt}
      {displayName}
      isAscensionProfile={formsInfo ? formsInfo.isAscensionProfile : false}
      isServantFormProfile={formsInfo ? formsInfo.isServantFormProfile : false}
    />
    {#if Array.isArray(svt.bondCEs) && svt.bondCEs.length > 0}
      <BondCeCard bondCEs={svt.bondCEs} {svt} {displayName} />
    {/if}
    {#each slots as slot, i (slot.slotKey || i)}
      <SlotCard {slot} viewState={captureCtx} />
    {/each}
  </div>
{/if}
<div class="f-capture-status" role="status" aria-live="polite" bind:this={statusEl}></div>
