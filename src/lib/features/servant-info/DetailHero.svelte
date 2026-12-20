<script lang="ts">
  import { IMAGE_VERSION } from "#core/constants";
  import { assetUrl } from "#core/asset-url";
  import { resolveAscensionName, resolveServantName } from "#core/i18n";
  import { appState } from "#stores/app.svelte";
  import { servantInfoState as st } from "#stores/servant-info.svelte";
  import { formatServantNo, getFormDisplayLabel, getRarityStars } from "#core/servant-info/formatters";

  const { svt, baseServant = null }: { svt: any; baseServant?: any } = $props();

  const baseName = $derived.by(() => {
    void appState.langVersion;
    return resolveServantName(
      svt.id,
      (baseServant && baseServant.name) || svt.name || "",
      svt.originalName || (baseServant && baseServant.originalName) || "",
    );
  });
  const baseImgSrc = $derived(
    assetUrl((baseServant && baseServant.image) || `servants/${svt.id}/000.webp?v=${IMAGE_VERSION}`),
  );

  /* The portrait face and the displayed name follow the Saint Graph entry the carousel is showing. */
  const identity = $derived.by(() => {
    void appState.langVersion;
    const entry = st.activeSgEntry;
    const formConfig = svt.formatted?.formConfig || svt.formConfig;
    const formRule = formConfig && formConfig[String(st.activeFormIndex)];
    const allowFormName = Boolean(formRule && formRule.changeName === true);
    const entryJp = (entry && entry.originalName) || undefined;
    const formJp = (allowFormName && formRule.originalName) || undefined;
    const displayName =
      resolveAscensionName(entry && entry.name, entryJp) ||
      (allowFormName && resolveAscensionName(formRule.name, formJp)) ||
      baseName;
    const jpName = entryJp || formJp || svt.originalName || "";
    let targetFace: string | null;
    if (formRule && formRule.faces) {
      const stageKey = String((entry && (entry.ascensionStage || entry.key)) || "1");
      targetFace = formRule.faces[stageKey] || formRule.faces["1"] || null;
    } else {
      targetFace = (entry && entry.face) || null;
    }
    return { displayName, jpName, targetFace };
  });

  const portraitSrc = $derived(
    identity.targetFace ? assetUrl(`servants/${identity.targetFace}?v=${IMAGE_VERSION}`) : baseImgSrc,
  );
  const noStr = $derived(formatServantNo(svt.collectionNo, svt.id));
  const showJp = $derived(Boolean(identity.jpName) && identity.jpName !== identity.displayName);

  let portraitFailed = $state(false);
  let fallbackTried = false;

  /* First error falls back to the servant's base portrait, a second hides the image and shows the id. */
  function onPortraitError(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    if (!fallbackTried && img.getAttribute("src") !== baseImgSrc) {
      fallbackTried = true;
      img.setAttribute("src", baseImgSrc);
      return;
    }
    portraitFailed = true;
  }

  $effect(() => {
    void portraitSrc;
    portraitFailed = false;
    fallbackTried = false;
  });
</script>

<div class="servant-info-hero">
  <img
    class="servant-info-portrait"
    src={portraitSrc}
    alt={identity.displayName}
    hidden={portraitFailed}
    onerror={onPortraitError}
  />
  <div class="servant-slot-portrait-fallback" hidden={!portraitFailed}>{String(svt.id)}</div>
  <div class="servant-info-meta">
    <div class="servant-info-badges">
      <span class="badge-no">{noStr}</span>
      <span class="badge-class" hidden={!svt.className}><span>{svt.className || "-"}</span></span>
      <span class="badge-rarity">{getRarityStars(svt.rarity)}</span>
    </div>
    <div class="servant-info-name">{identity.displayName}</div>
    <div class="servant-info-jp" hidden={!showJp}>{identity.jpName}</div>
    {#if st.servantForms && st.servantForms.length > 1}
      <div class="f-form-selector-bar" data-servant-form="true">
        <div class="f-option-btn-group">
          {#each st.servantForms as sf (sf.index)}
            <button
              type="button"
              class={`f-option-btn${sf.index === st.activeFormIndex ? " active" : ""}`}
              aria-pressed={sf.index === st.activeFormIndex}
              onclick={() => st.setForm(sf.index)}
            >
              {getFormDisplayLabel(sf, { svtId: svt.id })}
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</div>
