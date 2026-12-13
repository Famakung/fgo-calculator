<script lang="ts">
  import { CEById } from "#stores/ce-data.svelte";
  import { ServantData } from "#stores/data.svelte";
  import { tr } from "#stores/app.svelte";
  import { assetUrl } from "#core/asset-url";

  const {
    group,
    membersKey = "members",
    onSelectCE,
  }: {
    group: { ceIds: string[]; members?: any[]; otherMembers?: any[] };
    membersKey?: "members" | "otherMembers";
    onSelectCE?: (ceId: string) => void;
  } = $props();

  let failedCEs = $state<string[]>([]);
  let failedServants = $state<string[]>([]);

  function markCEFailed(id: string) {
    if (!failedCEs.includes(id)) failedCEs = [...failedCEs, id];
  }
  function markServantFailed(id: string) {
    if (!failedServants.includes(id)) failedServants = [...failedServants, id];
  }

  const rowCEs = $derived(group.ceIds.map((id) => CEById.get(id)).filter(Boolean));
  const members = $derived(group[membersKey] || []);
</script>

<div class="cefilter-servant-card cefilter-combo-card">
  <div class="ce-badges cefilter-combo-ce-row">
    {#each group.ceIds as ceId (ceId)}
      {@const ce = CEById.get(ceId)}
      {#if ce}
        {#if onSelectCE}
          <button
            type="button"
            class="cefilter-combo-ce"
            aria-label={tr("ceFilter.selectCeAria", { name: ce.name })}
            title={ce.name}
            onclick={(e) => {
              e.stopPropagation();
              onSelectCE(ceId);
            }}
          >
            {#if failedCEs.includes(ceId)}
              <div class="cefilter-match-badge-fallback">{ceId}</div>
            {:else}
              <img
                class="cefilter-combo-ce-img"
                src={assetUrl(ce.thumbImage)}
                alt={ce.name}
                title={ce.name}
                loading="lazy"
                decoding="async"
                onerror={() => markCEFailed(ceId)}
              />
            {/if}
          </button>
        {:else}
          <div class="cefilter-combo-ce" title={ce.name}>
            {#if failedCEs.includes(ceId)}
              <div class="cefilter-match-badge-fallback">{ceId}</div>
            {:else}
              <img
                class="cefilter-combo-ce-img"
                src={assetUrl(ce.thumbImage)}
                alt={ce.name}
                title={ce.name}
                loading="lazy"
                decoding="async"
                onerror={() => markCEFailed(ceId)}
              />
            {/if}
          </div>
        {/if}
      {/if}
    {/each}
  </div>

  <div class="ce-badges cefilter-combo-servant-row">
    {#each members as entry, index (entry?.servant ? `${entry.servant.id}:${(entry.matchedAscensions ?? []).join(",")}` : index)}
      {#if entry?.servant}
        {@const d = ServantData.resolveEntryDisplay(entry, rowCEs)}
        {@const title = entry.servant.altName ? `${d.fullName} / ${entry.servant.altName}` : d.fullName}
        <div class="cefilter-combo-servant">
          {#if failedServants.includes(entry.servant.id)}
            <div class="servant-slot-portrait-fallback">{entry.servant.id}</div>
          {:else if d.altImgSrc}
            <div class="servant-swap-wrap">
              <img
                class="cefilter-match-badge cefilter-combo-servant-badge servant-swap-a"
                src={assetUrl(d.imgSrc)}
                alt={d.fullName}
                {title}
                loading="lazy"
                decoding="async"
                onerror={() => markServantFailed(entry.servant.id)}
              />
              <img
                class="cefilter-match-badge cefilter-combo-servant-badge servant-swap-b"
                src={assetUrl(d.altImgSrc)}
                alt={d.fullName}
                aria-hidden="true"
                loading="lazy"
                decoding="async"
              />
            </div>
          {:else}
            <img
              class="cefilter-match-badge cefilter-combo-servant-badge"
              src={assetUrl(d.imgSrc)}
              alt={d.fullName}
              {title}
              loading="lazy"
              decoding="async"
              onerror={() => markServantFailed(entry.servant.id)}
            />
          {/if}
        </div>
      {/if}
    {/each}
  </div>
</div>
