<script lang="ts">
  import { assetUrl } from "$core/asset-url";
  import { IMAGE_VERSION } from "$core/constants";

  /* A bonus CE's portrait: one img with the CE name as alt/title, or a rarity/id badge when the CE
     ships no icon or its image fails. */
  const { ce, className, fallbackClass }: { ce: any; className: string; fallbackClass: string } = $props();

  const label = $derived(ce?.name || String(ce?.id ?? ""));
  const fallbackText = $derived(ce?.rarity ? `★${ce.rarity}` : String(ce?.id ?? ""));
  const key = $derived(`${ce?.id}|${ce?.icon}`);
  let failedKey = $state<string | null>(null);
</script>

{#if !ce?.icon || failedKey === key}
  <div class={fallbackClass} title={label} aria-label={label}>{fallbackText}</div>
{:else}
  <img
    class={className}
    src={assetUrl(ce.icon) + "?v=" + IMAGE_VERSION}
    alt={label}
    title={label}
    loading="lazy"
    decoding="async"
    onerror={() => (failedKey = key)}
  />
{/if}
