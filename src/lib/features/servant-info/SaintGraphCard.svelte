<script lang="ts">
  import { IMAGE_VERSION } from "#core/constants";
  import { assetUrl } from "#core/asset-url";
  import { resolveCostumeLabel, translateAscensionStageLabel } from "#core/i18n";
  import { appState, tr } from "#stores/app.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { servantInfoState as st } from "#stores/servant-info.svelte";
  import { getFormDisplayLabel, resolveSaintGraphIndex } from "#core/servant-info/formatters";

  const { svt }: { svt: any } = $props();

  const entries = $derived<any[]>(Array.isArray(svt.saintGraphs) ? svt.saintGraphs : []);
  const isMash = $derived(Number(svt.id) === 800100 || Number(svt.collectionNo) === 1);
  const distinctForms = $derived(
    [...new Set(entries.map((e) => e.form).filter((f) => f !== undefined))].sort((a, b) => a - b),
  );
  const hasIsolatedFormTabs = $derived(!isMash && distinctForms.length > 1);

  /* Resolved at init, before the first `<img>` mounts, so a changelog dress jump never downloads the
     Ascension 1 Saint Graph on its way to the costume. */
  function initialView(): { form: number | null; idx: number } {
    let form: number | null = hasIsolatedFormTabs
      ? distinctForms.includes(st.activeFormIndex)
        ? st.activeFormIndex
        : distinctForms[0]
      : null;
    let list = form === null ? entries : entries.filter((e) => e.form === form);
    let idx = 0;
    const costumeId = st.initialCostumeId;
    if (costumeId != null) {
      if (form !== null) {
        const target = entries[resolveSaintGraphIndex(entries, costumeId)];
        if (target && String(target.key) === String(costumeId) && distinctForms.includes(target.form)) {
          form = target.form;
          list = entries.filter((e) => e.form === form);
        }
      }
      idx = resolveSaintGraphIndex(list, costumeId);
    }
    return { form, idx };
  }

  const init = initialView();
  let sgForm = $state<number | null>(init.form);
  let idx = $state(init.idx);
  let imgError = $state(false);

  const activeEntries = $derived(sgForm === null ? entries : entries.filter((e) => e.form === sgForm));
  const safeIdx = $derived(Math.max(0, Math.min(activeEntries.length - 1, idx)));
  const currentEntry = $derived<any>(activeEntries[safeIdx] || activeEntries[0] || null);
  const currentSrc = $derived(currentEntry ? assetUrl(`saint_graphs/${currentEntry.file}?v=${IMAGE_VERSION}`) : "");
  const atStart = $derived(safeIdx <= 0);
  const atEnd = $derived(safeIdx >= activeEntries.length - 1);

  const captionLabel = $derived.by(() => {
    const entry = currentEntry;
    if (!entry) return "";
    const fallback =
      [
        tr("servantInfo.modal.ascension1"),
        tr("servantInfo.modal.ascension2"),
        tr("servantInfo.modal.ascension3"),
        tr("servantInfo.modal.ascensionFinal"),
      ][safeIdx] || tr("servantInfo.modal.stageN", { n: safeIdx + 1 });
    return entry.kind === "costume"
      ? resolveCostumeLabel(entry.key, entry.label || fallback) || fallback
      : translateAscensionStageLabel(entry.label || fallback) || fallback;
  });
  const imgAlt = $derived(`${svt.name || ""} — ${captionLabel}`);

  const prefetched = new SvelteSet<string>();
  function prefetchNextSg() {
    if (typeof Image !== "function" || (navigator as any)?.connection?.saveData) return;
    const nextEntry = activeEntries[safeIdx + 1];
    if (!nextEntry?.file) return;
    const url = assetUrl(`saint_graphs/${nextEntry.file}?v=${IMAGE_VERSION}`);
    if (prefetched.has(url)) return;
    prefetched.add(url);
    const pre = new Image();
    pre.decoding = "async";
    pre.src = url;
  }

  function syncOut() {
    const entry = currentEntry;
    if (!entry) return;
    st.activeSgEntry = entry;
    if (entry.form !== undefined) {
      st.lastSgIdxByForm[entry.form] = safeIdx;
      if (entry.form !== st.activeFormIndex) st.activeFormIndex = entry.form;
    }
    const stage = entry.ascensionStage || (entry.kind === "costume" ? "1" : null);
    if (stage) st.setAscensionStage(stage, { syncSg: false });
  }

  function step(delta: number) {
    const next = Math.max(0, Math.min(activeEntries.length - 1, safeIdx + delta));
    if (next === safeIdx) return;
    idx = next;
    syncOut();
  }

  function stepToAscension(stageStr: string) {
    const i = activeEntries.findIndex((e) => e.kind === "ascension" && String(e.ascensionStage) === String(stageStr));
    if (i >= 0 && i !== safeIdx) {
      idx = i;
      syncOut();
    }
  }

  function selectForm(f: number) {
    if (f === sgForm) return;
    sgForm = f;
    idx = st.lastSgIdxByForm[f] ?? 0;
    if (f !== st.activeFormIndex) st.activeFormIndex = f;
  }

  function formLabel(f: number): string {
    void appState.langVersion;
    const sf = st.servantForms && st.servantForms.find((item) => item.index === f);
    const formConfig = svt.formatted?.formConfig || svt.formConfig;
    const fc = formConfig && formConfig[String(f)];
    const entry = sf || (fc ? { ...fc, label: fc.label || fc.name || `Form ${f + 1}` } : { label: `Form ${f + 1}` });
    return getFormDisplayLabel(entry, { svtId: svt.id });
  }

  /* Publish the visible entry to the shared store so the hero's face and the slot titles follow. */
  $effect(() => {
    const entry = currentEntry;
    if (!entry) return;
    st.activeSgEntry = entry;
    if (entry.form !== undefined) st.lastSgIdxByForm[entry.form] = safeIdx;
  });

  /* Follow a form picked elsewhere (hero, profile, a slot card). */
  $effect(() => {
    const f = st.activeFormIndex;
    if (!hasIsolatedFormTabs || f === sgForm || !distinctForms.includes(f)) return;
    sgForm = f;
    idx = st.lastSgIdxByForm[f] ?? 0;
  });

  /* The keyed `<img>` remounts on every src change, so a fresh error state starts each time. */
  $effect(() => {
    void currentSrc;
    imgError = false;
  });

  $effect(() => {
    st.sgStep = step;
    st.sgStepToAscension = stepToAscension;
    return () => {
      st.sgStep = null;
      st.sgStepToAscension = null;
    };
  });

  /* A dress jump landed the carousel on its costume before the other cards existed; now that they do,
     run the form/ascension sync a manual step would (e.g. a dress on another combat form). */
  let resynced = false;
  $effect(() => {
    if (resynced) return;
    resynced = true;
    if (st.initialCostumeId != null) syncOut();
  });
</script>

<div class="f-section-box">
  {#if hasIsolatedFormTabs}
    <div class="f-form-selector-bar" data-servant-form="true">
      <div class="f-option-btn-group">
        {#each distinctForms as f (f)}
          <button
            type="button"
            class={`f-option-btn${f === sgForm ? " active" : ""}`}
            aria-pressed={f === sgForm}
            onclick={() => selectForm(f)}
          >
            {formLabel(f)}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <div class="f-section-header">
    <span class="f-section-title">{tr("servantInfo.modal.saintGraph")}</span>
  </div>
  <div class="f-section-separator" aria-hidden="true"></div>
  <div class="f-sg-viewer">
    <div class="f-sg-stage-wrap">
      {#if entries.length > 1}
        <button
          type="button"
          class={`f-option-btn f-sg-nav-btn${atStart ? " f-sg-nav-btn--hidden" : ""}`}
          aria-label={tr("servantInfo.modal.prevStage")}
          aria-hidden={atStart}
          tabindex={atStart ? -1 : 0}
          disabled={atStart}
          onclick={() => step(-1)}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            stroke-width="2.25"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M15 6l-6 6 6 6"></path>
          </svg>
        </button>
      {/if}
      <div class="f-sg-slot" hidden={imgError}>
        {#key currentSrc}
          <img
            class="f-sg-img"
            src={currentSrc}
            alt={imgAlt}
            width="512"
            height="724"
            fetchpriority="high"
            decoding="async"
            onload={prefetchNextSg}
            onerror={() => (imgError = true)}
          />
        {/key}
      </div>
      {#if entries.length > 1}
        <button
          type="button"
          class={`f-option-btn f-sg-nav-btn${atEnd ? " f-sg-nav-btn--hidden" : ""}`}
          aria-label={tr("servantInfo.modal.nextStage")}
          aria-hidden={atEnd}
          tabindex={atEnd ? -1 : 0}
          disabled={atEnd}
          onclick={() => step(1)}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            stroke-width="2.25"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6"></path>
          </svg>
        </button>
      {/if}
    </div>
    <div class="f-sg-caption" aria-live="polite">{captionLabel}</div>
    <div class="f-sg-error" hidden={!imgError}>{tr("servantInfo.modal.sgUnavailable")}</div>
  </div>
</div>
