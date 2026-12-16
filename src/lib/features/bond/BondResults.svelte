<script lang="ts">
  import { bondState } from "#stores/bond.svelte";
  import { Quest } from "#core/domain";
  import { assetUrl } from "#core/asset-url";
  import { getLocaleVersion, ServantData } from "#stores/data.svelte";
  import { getCeLocaleVersion, CEById, CEOptionById } from "#stores/ce-data.svelte";
  import { tr } from "#stores/app.svelte";

  let resultsEl = $state<HTMLElement | null>(null);
  let failedIds = $state<string[]>([]);

  function markFailed(key: string) {
    if (!failedIds.includes(key)) failedIds = [...failedIds, key];
  }

  const slotResults = $derived(bondState.slotResults);
  const teapotOut = $derived(slotResults.some((sr: any) => sr.teapotOut));
  const rest = $derived(slotResults.filter((sr: any) => sr.teapotOffRuns > 0));

  /* Names are localized in place on the store objects; keying the cards on the locale generation
     repaints them when the language switches. */
  const localeTick = $derived(getLocaleVersion() + getCeLocaleVersion());

  /* Re-resolve display names from the live data stores so a card rendered from a stored plan still
     picks up a language switch. `sr`/`ce` keep their snapshot strings as the fallback. */
  function ascFromImage(image: string | null | undefined): string | null {
    if (!image) return null;
    const m = String(image).match(/\/([^/?]+)\.webp/);
    return m ? m[1] : null;
  }

  function liveServantDisplay(sr: any): { name: string; altName: string | null } {
    const svt = ServantData.getServant(sr.servantId);
    if (!svt) return { name: sr.name, altName: sr.altName || null };
    const name = ServantData.getAscensionName(sr.servantId, ascFromImage(sr.image)) || svt.name || sr.name;
    const altName = sr.altName ? svt.altName || sr.altName : null;
    return { name, altName };
  }

  function liveAppliedCeDisplay(ce: any): { name: string; altName: string | null } {
    if (ce.id === "frontline") return { name: tr("bond.frontline"), altName: null };
    if (ce.isMaxBond && typeof ce.id === "string" && ce.id.startsWith("maxbond_")) {
      const svtId = ce.id.slice(8);
      const svt = ServantData.getServant(svtId);
      const name = (svt && ServantData.getAscensionName(svtId, ascFromImage(ce.image))) || ce.name;
      return { name, altName: ce.altName ? svt?.altName || ce.altName : null };
    }
    if (ce.isSupport && typeof ce.id === "string" && ce.id.startsWith("support_")) {
      const svtId = ce.id.slice(8);
      const svt = ServantData.getServant(svtId);
      const name = (svt && ServantData.getAscensionName(svtId, ascFromImage(ce.image))) || ce.name;
      return { name, altName: ce.altName ? svt?.altName || ce.altName : null };
    }
    const live = CEById.get(ce.id) || CEOptionById.get(ce.id);
    return { name: live?.name || ce.name, altName: null };
  }

  /* Legacy scrolls the results into view 100ms after each calculate; `slotResults` is a fresh array every
     time, so this effect re-runs on every plan and not just when the panel first shows. */
  $effect(() => {
    const visible = bondState.resultsVisible;
    void slotResults;
    const el = resultsEl;
    if (!visible || !el) return;
    const timer = setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    return () => clearTimeout(timer);
  });
</script>

{#snippet resultCard(sr: any, afterTeapot: boolean)}
  {@const phase = afterTeapot ? "off" : "on"}
  {@const runs = afterTeapot ? sr.teapotOffRuns : sr.teapotOut ? sr.teapotRuns : sr.runs}
  {@const bonus = afterTeapot ? sr.totalBonus : sr.totalBonus + sr.teapotBonus}
  {@const apTotal = runs * bondState.resultApPerRun}
  {@const phaseRows = (afterTeapot ? sr.offPlan : sr.bondPlan)?.rows || []}
  {@const showLevels = phaseRows.length > 0 && (sr.teapotOut || (afterTeapot ? sr.offPlan : sr.bondPlan).spansLevels)}
  {@const svtDisplay = liveServantDisplay(sr)}
  <div class="bond-result-servant-card" data-result-key={`${sr.index}:${sr.servantId}:${phase}`}>
    {#if sr.image}
      {#if failedIds.includes(`${phase}:${sr.index}:portrait`)}
        <div class="servant-slot-portrait-fallback">{sr.servantId}</div>
      {:else if sr.altImage}
        <div class="servant-swap-wrap">
          <img
            class="servant-slot-portrait servant-swap-a"
            src={assetUrl(sr.image)}
            alt={svtDisplay.name}
            loading="lazy"
            decoding="async"
            onerror={() => markFailed(`${phase}:${sr.index}:portrait`)}
          />
          <img
            class="servant-slot-portrait servant-swap-b"
            src={assetUrl(sr.altImage)}
            alt={svtDisplay.name}
            aria-hidden="true"
            loading="lazy"
            decoding="async"
          />
        </div>
      {:else}
        <img
          class="servant-slot-portrait"
          src={assetUrl(sr.image)}
          alt={svtDisplay.name}
          loading="lazy"
          decoding="async"
          onerror={() => markFailed(`${phase}:${sr.index}:portrait`)}
        />
      {/if}
    {:else}
      <div class="servant-slot-portrait-fallback">{sr.servantId}</div>
    {/if}

    <div class="servant-slot-name" class:servant-swap-name={!!svtDisplay.altName}>
      {#if svtDisplay.altName}
        <span class="servant-swap-a">{svtDisplay.name}</span><span class="servant-swap-b" aria-hidden="true">
          {svtDisplay.altName}
        </span>
      {:else}
        {svtDisplay.name}
      {/if}
    </div>

    {#if sr.appliedCEs.length > 0 || (!afterTeapot && sr.teapotRuns > 0)}
      <div class="ce-badges grid-micro">
        {#each sr.appliedCEs as ce, ci (ce.id + "-" + ci)}
          {@const ceKey = `${phase}:${sr.index}:ce:${ci}`}
          {@const ceDisplay = liveAppliedCeDisplay(ce)}
          {#if ce.isMaxBond || ce.isSupport}
            <div class="bond-result-ce-maxbond-wrap">
              {#if failedIds.includes(ceKey)}
                <div class="bond-result-ce-fallback">+{ce.bonus}%</div>
              {:else if ce.altImage}
                <div class="servant-swap-wrap">
                  <img
                    class="bond-result-ce-img servant-swap-a"
                    src={assetUrl(ce.image)}
                    alt={ceDisplay.name}
                    title={`${ceDisplay.altName ? `${ceDisplay.name} / ${ceDisplay.altName}` : ceDisplay.name} +${ce.bonus}%`}
                    loading="lazy"
                    decoding="async"
                    onerror={() => markFailed(ceKey)}
                  />
                  <img
                    class="bond-result-ce-img servant-swap-b"
                    src={assetUrl(ce.altImage)}
                    alt={ceDisplay.name}
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              {:else}
                <img
                  class="bond-result-ce-img"
                  src={assetUrl(ce.image)}
                  alt={ceDisplay.name}
                  title={`${ceDisplay.name} +${ce.bonus}%`}
                  loading="lazy"
                  decoding="async"
                  onerror={() => markFailed(ceKey)}
                />
              {/if}
              {#if !failedIds.includes(`${ceKey}:icon`)}
                <img
                  class="bond-result-ce-maxbond-icon"
                  src={assetUrl(ce.isMaxBond ? "icons/bond_icon.webp" : "icons/fp_icon.webp")}
                  alt={ce.isMaxBond ? tr("bond.bond15") : tr("bond.frontlineSupport")}
                  title={ce.isMaxBond ? tr("bond.bond15PctTitle") : tr("bond.frontlineSupport")}
                  onerror={() => markFailed(`${ceKey}:icon`)}
                />
              {/if}
            </div>
          {:else if ce.isFlatBonus}
            {#if failedIds.includes(ceKey)}
              <div class="bond-result-ce-fallback">{tr("bond.pts", { n: ce.flatBonus })}</div>
            {:else}
              <img
                class="bond-result-ce-img"
                src={assetUrl(ce.thumbImage)}
                alt={ceDisplay.name}
                title={`${ceDisplay.name} ${tr("bond.pts", { n: ce.flatBonus })}`}
                loading="lazy"
                decoding="async"
                onerror={() => markFailed(ceKey)}
              />
            {/if}
          {:else}
            {#if failedIds.includes(ceKey)}
              <div class="bond-result-ce-fallback">+{ce.bonus}%</div>
            {:else}
              <img
                class="bond-result-ce-img"
                src={assetUrl(ce.thumbImage || ce.image)}
                alt={ceDisplay.name}
                title={`${ceDisplay.name} +${ce.bonus}%`}
                loading="lazy"
                decoding="async"
                onerror={() => markFailed(ceKey)}
              />
            {/if}
          {/if}
        {/each}

        {#if !afterTeapot && sr.teapotRuns > 0}
          {@const paid = `${sr.teapotRuns} ${sr.teapotRuns === 1 ? tr("bond.runSingular") : tr("bond.runPlural")}`}
          {@const teapotKey = `${phase}:${sr.index}:teapot`}
          {#if failedIds.includes(teapotKey)}
            <div class="bond-result-ce-fallback">×2</div>
          {:else}
            <img
              class="bond-result-ce-img"
              src={assetUrl("icons/teapot.webp")}
              alt={tr("bond.teapot")}
              title={sr.teapotOut ? tr("bond.teapotTitleOut", { paid }) : tr("bond.teapotTitle")}
              loading="lazy"
              decoding="async"
              onerror={() => markFailed(teapotKey)}
            />
          {/if}
        {/if}
      </div>
    {/if}

    <div class="bond-result-bond-info">
      {bonus > 0
        ? `${bondState.resultBondPerRun.toLocaleString()}(+${bonus.toLocaleString()})`
        : bondState.resultBondPerRun.toLocaleString()}
    </div>

    <div class="bond-result-runs">{runs} {runs === 1 ? tr("bond.runSingular") : tr("bond.runPlural")}</div>

    {#if bondState.resultApPerRun > 0 && runs > 0}
      <div class="bond-result-ap">{apTotal.toLocaleString()} AP</div>
      <div class="bond-result-fruit">
        {#if !failedIds.includes(`${phase}:${sr.index}:fruit`)}
          <img
            class="bond-result-fruit-img"
            src={assetUrl("icons/100_bordered.webp")}
            alt={tr("bond.goldenFruit")}
            loading="lazy"
            decoding="async"
            onerror={() => markFailed(`${phase}:${sr.index}:fruit`)}
          />
        {/if}
        <span class="bond-result-fruit-count">×{Quest.goldenFruit(apTotal, bondState.maxAp).toLocaleString()}</span>
      </div>
    {/if}

    {#if showLevels}
      <div class="bond-result-levels">
        {#each phaseRows as row, ri (ri)}
          <div class="bond-result-level-label">{tr("bond.bondLvRange", { from: row.from, to: row.to })}</div>
          <div class="bond-result-level-runs">
            {row.runs}
            {row.runs === 1 ? tr("bond.runSingular") : tr("bond.runPlural")}
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

<div class="results" id="bondResults" class:visible={bondState.resultsVisible} bind:this={resultsEl}>
  <div class="card results-card">
    <div class="card-inner">
      <div class="card-title" data-i18n="bond.resultsTitle">{tr("bond.resultsTitle")}</div>
      <div id="bondResultContent">
        {#if slotResults.length > 0}
          <div class="bond-result-servant-grid">
            {#each slotResults as sr (sr.index + ":" + localeTick)}
              {@render resultCard(sr, false)}
            {/each}
          </div>

          {#if teapotOut}
            <div class="bond-teapot-exhaust">
              <div class="bond-teapot-badge">
                <span data-i18n="bond.outOfTeapot">{tr("bond.outOfTeapot")}</span>
                {#if !failedIds.includes("exhaust-teapot")}
                  <img
                    src={assetUrl("icons/teapot.webp")}
                    alt=""
                    width="142"
                    height="155"
                    onerror={() => markFailed("exhaust-teapot")}
                  />
                {/if}
              </div>
            </div>
            {#if rest.length > 0}
              <div class="bond-result-servant-grid">
                {#each rest as sr (sr.index + ":" + localeTick)}
                  {@render resultCard(sr, true)}
                {/each}
              </div>
            {/if}
          {/if}
        {/if}
      </div>
    </div>
  </div>
</div>
