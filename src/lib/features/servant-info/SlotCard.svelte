<script lang="ts">
  import { untrack } from "svelte";
  import { assetUrl } from "#core/asset-url";
  import { tr } from "#stores/app.svelte";
  import { servantInfoState as st } from "#stores/servant-info.svelte";
  import { getTargetStageForAscensionForm, getVariantByTier } from "#core/servant-info/effect-diff";
  import {
    buildNpView,
    buildSkillView,
    getMatchingFormIdxForStage,
    getSupportedTiersForForm,
    slotHasServantForms,
    type OptionBarView,
    type SlotViewState,
  } from "./detail-view";
  import { attachSlotCapture, type CaptureCtx } from "./capture";
  import EffectsList from "./EffectsList.svelte";

  const {
    slot,
    viewState,
    capture = true,
    initialTier = null,
    initialForm = 0,
  }: {
    slot: any;
    viewState: SlotViewState;
    capture?: boolean;
    initialTier?: number | null;
    initialForm?: number;
  } = $props();

  const isNp = $derived(slot.type === "np");
  const hasServantForms = $derived(
    slotHasServantForms(slot, viewState) && !!viewState.servantForms && viewState.servantForms.length > 1,
  );

  /* Non-servant-form slots pick their own form locally; servant-form slots follow the shared store. */
  // svelte-ignore state_referenced_locally
  let skillForm = $state(initialForm);
  let skillOption = $state(0);
  let skillSub = $state(0);
  // svelte-ignore state_referenced_locally
  let npForm = $state(initialForm);
  let npOption = $state(0);
  let effectOption = $state(0);
  let effectSub = $state(0);

  const localForm = $derived(isNp ? npForm : skillForm);
  const currentFormIdx = $derived(hasServantForms ? viewState.activeFormIndex || 0 : localForm);
  const validTiers = $derived(getSupportedTiersForForm(slot, currentFormIdx, viewState));

  function maxTierFor(formIdx: number): number {
    const tiers = getSupportedTiersForForm(slot, formIdx, viewState);
    return tiers.length > 0 ? Math.max(...tiers) : 0;
  }

  // A one-time seed: the effect below re-syncs it whenever the shared form changes.
  // svelte-ignore state_referenced_locally
  let activeTier = $state<number>(
    initialTier !== null
      ? initialTier
      : slot.activeTierByForm && slot.activeTierByForm[currentFormIdx] !== undefined
        ? slot.activeTierByForm[currentFormIdx]
        : maxTierFor(currentFormIdx),
  );

  /* Follow the shared form: restore that form's remembered tier, else its strongest. */
  $effect(() => {
    const f = currentFormIdx;
    const valid = getSupportedTiersForForm(slot, f, viewState);
    untrack(() => {
      const stored = slot.activeTierByForm ? slot.activeTierByForm[f] : undefined;
      const next = stored !== undefined && valid.includes(stored) ? stored : valid.length > 0 ? Math.max(...valid) : 0;
      if (next !== activeTier) activeTier = next;
    });
  });

  /* Keep the slot object (read by the capture engine) in step with the rendered tier. */
  $effect(() => {
    slot.activeTier = activeTier;
    if (!slot.activeTierByForm) slot.activeTierByForm = {};
    slot.activeTierByForm[currentFormIdx] = activeTier;
  });

  const variant = $derived(getVariantByTier(slot, activeTier));
  const skillView = $derived(
    isNp
      ? null
      : buildSkillView(slot, variant, viewState, { formIdx: skillForm, option: skillOption, subOption: skillSub }),
  );
  const npView = $derived(
    isNp
      ? buildNpView(slot, variant, viewState, {
          selectedForm: npForm,
          npOption,
          effectOption,
          effectSubOption: effectSub,
        })
      : null,
  );
  const view = $derived(skillView || npView);
  const iconSrc = $derived(skillView ? skillView.iconSrc : null);
  const title = $derived(view ? view.title : "");

  const rankUpTiers = $derived([...validTiers].sort((a, b) => a - b).slice(1));
  const strengthenIcon = $derived(assetUrl(isNp ? "icons/rankup_np.webp" : "icons/rankup_skill.webp"));

  let iconFailed = $state(false);
  $effect(() => {
    void iconSrc;
    iconFailed = false;
  });

  function toggleTier(idx: number, tier: number) {
    const sorted = [...validTiers].sort((a, b) => a - b);
    const next = activeTier >= tier ? sorted[idx] : tier;
    if (activeTier !== next) activeTier = next;
  }

  function pickForm(mode: string, value: number, label: string) {
    if (mode === "servant") {
      st.setForm(value);
      return;
    }
    if (isNp) {
      if (npForm !== value) {
        npForm = value;
        npOption = 0;
        effectOption = 0;
        effectSub = 0;
      }
    } else if (skillForm !== value) {
      skillForm = value;
      skillOption = 0;
      skillSub = 0;
    }
    if (mode === "ascension") st.setAscensionStage(getTargetStageForAscensionForm(label));
  }

  function pickOption(barIdx: number, idx: number) {
    if (isNp) {
      if (barIdx === 0) {
        effectOption = idx;
        effectSub = 0;
      } else effectSub = idx;
    } else if (barIdx === 0) {
      skillOption = idx;
      skillSub = 0;
    } else skillSub = idx;
  }

  function pickNpOption(idx: number) {
    if (npView?.npOptions?.target === "form") {
      if (npForm === idx) return;
      npForm = idx;
      npOption = 0;
      effectOption = 0;
      effectSub = 0;
      return;
    }
    if (npOption === idx) return;
    npOption = idx;
    effectOption = 0;
    effectSub = 0;
  }

  /* An ascension change from the Saint Graph (or another card) selects the matching local form. */
  $effect(() => {
    const stage = viewState.activeAscensionStage;
    if (!stage || !variant || !variant.forms || variant.forms.length <= 1) return;
    if (!variant.forms.some((f: any) => f.isAscension || /ascension/i.test(f.label || ""))) return;
    const i = getMatchingFormIdxForStage(variant.forms, stage);
    if (i >= 0 && i !== untrack(() => localForm)) {
      if (isNp) npForm = i;
      else skillForm = i;
    }
  });

  let cardEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const el = cardEl;
    if (!capture || !el) return;
    return attachSlotCapture(el, slot, viewState as CaptureCtx);
  });

  function optionBarsFor(): OptionBarView[] {
    return view ? view.optionBars : [];
  }
  const bars = $derived(optionBarsFor());
</script>

<div
  class="f-section-box"
  bind:this={cardEl}
  data-active-skill-form={isNp ? undefined : hasServantForms ? viewState.activeFormIndex : skillForm}
  data-active-option={isNp ? undefined : skillOption}
  data-active-sub-option={isNp ? undefined : skillSub}
  data-active-np-form={isNp ? (hasServantForms ? viewState.activeFormIndex : npForm) : undefined}
  data-active-np-option={isNp ? npOption : undefined}
  data-active-np-effect-option={isNp ? effectOption : undefined}
  data-active-np-effect-sub-option={isNp ? effectSub : undefined}
>
  {#if view && view.formBar}
    <div
      class="f-form-selector-bar"
      data-servant-form={view.formBar.mode === "servant" ? "true" : undefined}
      data-ascension-form={view.formBar.mode === "ascension" ? "true" : undefined}
    >
      <div class="f-option-btn-group">
        {#each view.formBar.buttons as b (b.value)}
          <button
            type="button"
            class={`f-option-btn${b.value === view.formBar.activeValue ? " active" : ""}`}
            aria-pressed={b.value === view.formBar.activeValue}
            data-form-idx={b.value}
            data-form-label={b.label}
            onclick={() => pickForm(view.formBar!.mode, b.value, b.rawLabel ?? b.label)}
          >
            {b.label}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="f-section-header">
    <span class="f-section-title">
      {#if iconSrc && !iconFailed}
        <img
          class="f-skill-icon"
          src={iconSrc}
          alt=""
          width="32"
          height="32"
          decoding="async"
          onerror={() => (iconFailed = true)}
        />
      {/if}
      <span class="f-title-text">{title}</span>
      {#if rankUpTiers.length > 0}
        <span class="f-strengthen-icons">
          {#each rankUpTiers as tier, idx (tier)}
            <button
              type="button"
              class={`f-strengthen-btn ${activeTier >= tier ? "active" : "inactive"}`}
              aria-pressed={activeTier >= tier}
              aria-label={rankUpTiers.length === 1
                ? tr("servantInfo.modal.rankUp")
                : tr("servantInfo.modal.rankUpN", { n: idx + 1 })}
              title={rankUpTiers.length === 1
                ? tr("servantInfo.modal.rankUp")
                : tr("servantInfo.modal.rankUpN", { n: idx + 1 })}
              onclick={() => toggleTier(idx, tier)}
            >
              <img class="f-strengthen-icon" src={strengthenIcon} alt="" width="24" height="24" decoding="async" />
            </button>
          {/each}
        </span>
      {/if}
    </span>
    {#if skillView && skillView.cooldownText}
      <span class="f-cooldown-text">
        {skillView.cooldownText}
        {#if skillView.cooldownMarks.length > 0}
          <span class="f-rankup-marks">
            {#each skillView.cooldownMarks as m, i (i)}
              <span class={`f-rankup-mark f-rankup-mark--${m}`}>▲</span>
            {/each}
          </span>
        {/if}
      </span>
    {/if}
  </div>
  <div class="f-section-separator" aria-hidden="true"></div>

  {#if npView && npView.npOptions}
    <div class="f-np-options-bar f-option-selector-bar">
      <div class="f-option-btn-group">
        {#each npView.npOptions.labels as label, i (i)}
          <button
            type="button"
            class={`f-option-btn${i === npView.npOptions.activeIdx ? " active" : ""}`}
            aria-pressed={i === npView.npOptions.activeIdx}
            onclick={() => pickNpOption(i)}
          >
            {label}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if npView && npView.metaLines.length > 0}
    <div class="f-np-meta">
      {#each npView.metaLines as line, i (i)}
        <span class="f-hit-badge">{line}</span>
      {/each}
    </div>
  {/if}

  {#each bars as bar, barIdx (barIdx)}
    <div class="f-option-selector-bar">
      <div class="f-option-btn-group">
        {#each bar.labels as label, i (i)}
          <button
            type="button"
            class={`f-option-btn${i === bar.activeIdx ? " active" : ""}`}
            aria-pressed={i === bar.activeIdx}
            onclick={() => pickOption(barIdx, i)}
          >
            {label}
          </button>
        {/each}
      </div>
    </div>
  {/each}

  <div class="f-effects-container">
    {#if view}
      <EffectsList effects={view.effects} emptyText={view.emptyText} />
    {/if}
  </div>
</div>
