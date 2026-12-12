<script lang="ts">
  import { tr } from "$stores/app.svelte";
  import { servantInfoState as st } from "$stores/servant-info.svelte";
  import {
    formatNumber,
    getFormDisplayLabel,
    getRarityStars,
    normalizeProfileForms,
  } from "$core/servant-info/formatters";
  import { getTargetStageForAscensionForm } from "$core/servant-info/effect-diff";
  import { getMatchingFormIdxForStage } from "./detail-view";
  import { attachProfileMarkdownMenu } from "./capture";

  const {
    svt,
    displayName,
    isAscensionProfile,
    isServantFormProfile,
  }: { svt: any; displayName: string; isAscensionProfile: boolean; isServantFormProfile: boolean } = $props();

  const formsToUse = $derived<any[]>(normalizeProfileForms(svt, svt.formatted?.profile));
  const hasMultipleForms = $derived(formsToUse.length > 1);
  const hasMultipleClasses = $derived(
    formsToUse.some((f) => f.className && f.className.toLowerCase() !== formsToUse[0].className.toLowerCase()),
  );

  /* Which profile form is on screen. A servant-form profile follows the shared form index; an
     ascension profile follows the shared ascension stage; anything else shows the first form. */
  const displayIdx = $derived.by(() => {
    if (!hasMultipleForms) return 0;
    if (isAscensionProfile) {
      const stage = st.activeAscensionStage;
      if (stage) {
        const i = getMatchingFormIdxForStage(formsToUse, stage);
        if (i >= 0) return i;
      }
      return 0;
    }
    if (!isServantFormProfile) return 0;
    const g = st.activeFormIndex;
    const list = st.servantForms;
    const current = list && list[g];
    const label = (current ? current.label || "" : "").toLowerCase();
    let matchIdx = formsToUse.findIndex(
      (f) =>
        (f.globalFormIndex !== undefined && f.globalFormIndex === g) ||
        (label && (f.label || "").trim().toLowerCase() === label),
    );
    if (matchIdx < 0 && !label.includes("ortinax") && g < formsToUse.length) matchIdx = g;
    if (matchIdx < 0) matchIdx = 0;
    return matchIdx;
  });

  const activeForm = $derived<any>(formsToUse[displayIdx] || formsToUse[0]);
  const unknownLabel = $derived(tr("term.gender.unknown"));

  function selectForm(idx: number) {
    const f = formsToUse[idx];
    if (!f) return;
    if (isServantFormProfile) st.setForm(f.globalFormIndex !== undefined ? f.globalFormIndex : idx);
    else if (isAscensionProfile) st.setAscensionStage(getTargetStageForAscensionForm(f.label) ?? null);
  }

  let cardEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!cardEl) return;
    return attachProfileMarkdownMenu(cardEl, svt, displayName);
  });
</script>

<div class="f-section-box" bind:this={cardEl} role="group" aria-label={tr("servantInfo.modal.profileStatus")}>
  {#if hasMultipleForms}
    <div class="f-form-selector-bar" data-servant-form={isServantFormProfile ? "true" : undefined}>
      <div class="f-option-btn-group">
        {#each formsToUse as f, i (i)}
          <button
            type="button"
            class={`f-option-btn${i === displayIdx ? " active" : ""}`}
            aria-pressed={i === displayIdx}
            data-form-idx={i}
            data-form-label={f.label || ""}
            onclick={() => selectForm(i)}
          >
            {getFormDisplayLabel(f, { svtId: svt.id })}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <div class="f-section-header">
    <span class="f-section-title">{tr("servantInfo.modal.profileStatus")}</span>
  </div>
  <div class="f-section-separator" aria-hidden="true"></div>

  <div class="f-profile-table">
    <div class="f-table-row" hidden={!hasMultipleClasses}>
      <span class="f-table-label">{tr("servantInfo.modal.class")}</span>
      <span class="f-table-val">{activeForm.className || ""}</span>
    </div>
    <div class="f-table-row">
      <span class="f-table-label">{tr("servantInfo.modal.alignment")}</span>
      <span class="f-table-val">{activeForm.alignment || unknownLabel}</span>
    </div>
    <div class="f-table-row">
      <span class="f-table-label">{tr("servantInfo.modal.subAttr")}</span>
      <span class="f-table-val">{activeForm.subAttr || unknownLabel}</span>
    </div>
    <div class="f-table-row">
      <span class="f-table-label">{tr("servantInfo.modal.gender")}</span>
      <span class="f-table-val">{activeForm.gender || unknownLabel}</span>
    </div>
    <div class="f-table-row">
      <span class="f-table-label">{tr("servantInfo.modal.rarity")}</span>
      <span class="f-table-val">{getRarityStars(activeForm.rarity)}</span>
    </div>
  </div>

  <div class="f-stats-grid">
    <div class="f-stat-col">
      <span class="f-stat-title">{tr("servantInfo.modal.hpHeader")}</span>
      <span class="f-stat-numbers">
        {formatNumber(activeForm.hpBase)} / <strong>{formatNumber(activeForm.hpMax)}</strong>
      </span>
    </div>
    <div class="f-stat-col">
      <span class="f-stat-title">{tr("servantInfo.modal.atkHeader")}</span>
      <span class="f-stat-numbers">
        {formatNumber(activeForm.atkBase)} / <strong>{formatNumber(activeForm.atkMax)}</strong>
      </span>
    </div>
  </div>

  <div class="f-deck-bar" hidden={!activeForm.cardDeck}>
    <span class="f-table-label">{tr("servantInfo.modal.commandCard")}</span>
    <div class="f-profile-deck-container">
      {#each (activeForm.cardDeck || "").split("") as ch, i (i)}
        <span class={`deck-card-chip card-${ch}`}>{ch}</span>
      {/each}
    </div>
    <div class="f-profile-hits-container">
      {#each activeForm.hits || [] as h, i (i)}
        <span class="f-hit-badge">{h}</span>
      {/each}
    </div>
  </div>

  <div class="f-traits-bar" hidden={!(activeForm.traits && activeForm.traits.length)}>
    <span class="f-table-label">{tr("servantInfo.modal.traits")}</span>
    <div class="f-profile-traits-container">
      {#each activeForm.traits || [] as trait, i (i)}
        <span class="f-trait-badge">{trait}</span>
      {/each}
    </div>
  </div>
</div>
