<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import { bondState } from "#stores/bond.svelte";
  import { ServantData, getLocaleVersion } from "#stores/data.svelte";
  import { assetUrl } from "#core/asset-url";
  import { tr } from "#stores/app.svelte";

  /* The servant whose ascension is being picked; null while the modal is closed. */
  const target = $derived(bondState.ascensionTarget);
  /* Servant names/labels are localized in place, so this repaints the picker on an EN<->TH switch. */
  const localeTick = $derived(getLocaleVersion());
  const title = $derived.by(() => {
    void localeTick;
    const t = bondState.ascensionTarget;
    return t ? (ServantData.getServant(t.servant.id)?.name ?? t.servant.name) : "";
  });
  let failedIds = $state<string[]>([]);

  function markFailed(id: string) {
    if (!failedIds.includes(id)) failedIds = [...failedIds, id];
  }
</script>

<Modal
  open={Boolean(target)}
  id="ascensionModal"
  labelledBy="ascensionModalTitle"
  onClose={() => bondState.closeAscension()}
>
  {#if target}
    <div class="servant-modal-header">
      <span class="ascension-modal-title" id="ascensionModalTitle">{title}</span>
      <button
        class="servant-modal-close"
        id="ascensionModalClose"
        type="button"
        aria-label={tr("filter.close")}
        onclick={() => bondState.closeAscension()}
      >
        ✕
      </button>
    </div>
    <div class="servant-picker-grid grid-sm servant-picker-grid--servant" id="ascensionPickerGrid">
      {#each ServantData.getAscensionOptions(target.servant.id) as asc (asc + ":" + localeTick)}
        {@const label = ServantData.getAscensionLabel(target.servant.id, asc)}
        <div
          class="servant-picker-item"
          role="button"
          tabindex="0"
          onclick={() => bondState.pickAscension(asc)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              bondState.pickAscension(asc);
            }
          }}
        >
          {#if failedIds.includes(`${target.servant.id}:${asc}`)}
            <div class="servant-slot-portrait-fallback">{target.servant.id}</div>
          {:else}
            <img
              src={assetUrl(ServantData.getImageForAscension(target.servant.id, asc))}
              alt={label}
              loading="lazy"
              decoding="async"
              onerror={() => markFailed(`${target.servant.id}:${asc}`)}
            />
          {/if}
          <div class="servant-picker-name">{label}</div>
        </div>
      {/each}
    </div>
  {/if}
</Modal>
