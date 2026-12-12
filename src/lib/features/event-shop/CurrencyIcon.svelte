<script lang="ts">
  import { assetUrl } from "$core/asset-url";
  import { IMAGE_VERSION } from "$core/constants";

  /* A shop currency's art: one fg-layer img the icon rules size, or the tier-colour letter badge
     when the currency ships no icon or its image fails. The alt names the currency by default; a
     decorative caller passes "" and the fallback letter goes aria-hidden too. */
  const { currency, tier, alt }: { currency: any; tier: string; alt?: string } = $props();

  const label = $derived(alt ?? currency?.name ?? "");
  const letter = $derived((tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : "").charAt(0));
  const key = $derived(`${currency?.id}|${tier}|${currency?.icon}`);
  let failedKey = $state<string | null>(null);
</script>

{#if !currency?.icon || failedKey === key}
  <div class="icon-fallback" data-tier={tier || undefined} aria-hidden={label === "" ? "true" : undefined}>
    {letter}
  </div>
{:else}
  <img
    class="fg-layer"
    src={assetUrl(currency.icon) + "?v=" + IMAGE_VERSION}
    alt={label}
    loading="lazy"
    decoding="async"
    onerror={() => (failedKey = key)}
  />
{/if}
