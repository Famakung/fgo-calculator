<script lang="ts">
  import { assetUrl } from "$core/asset-url";
  import { tr } from "$stores/app.svelte";
  import { parseEffectTokens, type EffectToken } from "$core/servant-info/effect-tokens";

  const { effects, emptyText = "" }: { effects: string[]; emptyText?: string } = $props();

  function hideOnError(e: Event) {
    (e.currentTarget as HTMLImageElement).hidden = true;
  }
</script>

{#snippet tokens(list: EffectToken[])}
  {#each list as tok, i (i)}
    {#if tok.t === "text"}{tok.v}{:else if tok.t === "demerit"}<span class="f-demerit-tag">
        {tr("servantInfo.modal.demerit")}
      </span>{:else if tok.t === "rankup"}<span class={`f-rankup-mark f-rankup-mark--${tok.tier}`}>
        ▲
      </span>{:else if tok.t === "icon"}<img
        class="f-buff-icon"
        src={assetUrl(`buff_icons/${tok.stem}.webp`)}
        alt=""
        width="24"
        height="24"
        loading="lazy"
        decoding="async"
        onerror={hideOnError}
      />{:else if tok.t === "overcharge"}<em class="f-overcharge-note">
        &lt;{@render tokens(tok.kids)}&gt;
      </em>{:else if tok.t === "scaling"}{#if tok.hasIcon}<em class="f-overcharge-note">
          &lt;{@render tokens(tok.kids)}&gt;
        </em>{:else}<em class="f-overcharge-note">{tok.token}</em>{/if}{:else if tok.t === "note"}<span
        class="f-effect-note"
      >
        &lt;{@render tokens(tok.kids)}&gt;
      </span>{/if}
  {/each}
{/snippet}

{#if !effects || effects.length === 0}
  <div class="f-table-val">{emptyText || tr("servantInfo.modal.emptyEffects")}</div>
{:else}
  <ul class="f-bullet-list">
    {#each effects as eff, i (i)}
      <li class="f-bullet-item">{@render tokens(parseEffectTokens(eff))}</li>
    {/each}
  </ul>
{/if}
