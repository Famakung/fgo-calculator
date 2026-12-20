<script module lang="ts">
  import type { Component } from "svelte";

  type DetailContentComponent = Component<{ displayName: string; bodyEl: HTMLElement | null }>;
  let cachedDetailContent: DetailContentComponent | null = null;
</script>

<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import { appState, tr } from "#stores/app.svelte";
  import { servantInfoState as st } from "#stores/servant-info.svelte";
  import { resolveServantName } from "#core/i18n";

  const svt = $derived(st.detailData);
  const baseServant = $derived(st.detailServant);

  const displayName = $derived.by(() => {
    void appState.langVersion;
    const data = svt;
    const base = baseServant;
    if (!data && !base) return "";
    return resolveServantName(
      (data && data.id) ?? (base && base.id),
      (base && base.name) || (data && data.name) || "",
      (data && data.originalName) || (base && base.originalName) || "",
    );
  });

  const title = $derived.by(() => {
    const data = svt;
    const base = baseServant;
    const name = displayName || (base && base.name) || "";
    if (!name) return tr("servantInfo.title");
    const collectionNo = (data && data.collectionNo) ?? (base && base.collectionNo);
    const id = (data && data.id) ?? (base && base.id);
    const noStr = collectionNo > 0 ? `No.${String(collectionNo).padStart(3, "0")}` : `ID.${id}`;
    return `${noStr} ${name}`;
  });

  let bodyEl = $state<HTMLElement | null>(null);
  let DetailContent: DetailContentComponent | null = $state(cachedDetailContent);
  let detailContentLoading = false;

  /* Keep the modal shell eager so the loading popup opens on frame 1, while deferring the heavy
     detail cards and capture engine to a lazy chunk loaded in parallel with the servant JSON. */
  $effect(() => {
    if (st.detailOpen && !DetailContent && !detailContentLoading) {
      detailContentLoading = true;
      void import("./ServantDetailContent.svelte")
        .then((m) => {
          cachedDetailContent = m.default;
          DetailContent = m.default;
        })
        .catch((e) => {
          console.warn("ServantDetailContent failed to load", e);
          st.closeDetail();
        })
        .finally(() => {
          detailContentLoading = false;
        });
    }
  });

  /* Language switch while open: re-fetch in the new locale, keep the current form and scroll offset. */
  let langSeen = -1;
  $effect(() => {
    const v = appState.langVersion;
    if (langSeen === -1) {
      langSeen = v;
      return;
    }
    if (v === langSeen) return;
    langSeen = v;
    st.reloadActiveForLanguage(bodyEl ? bodyEl.scrollTop : 0);
  });
</script>

<Modal
  open={st.detailOpen}
  id="servantInfoModal"
  labelledBy="servantInfoModalTitle"
  modalClass="servant-info-modal"
  openerEl={st.detailOpener}
  onClose={() => st.closeDetail()}
>
  <div class="servant-modal-header">
    <div class="ascension-modal-title" id="servantInfoModalTitle">{title}</div>
    <button
      class="servant-modal-close"
      id="servantInfoModalClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={() => st.closeDetail()}
    >
      ✕
    </button>
  </div>
  <div class="cefilter-modal-body servant-info-modal-body" id="servantInfoModalBody" bind:this={bodyEl}>
    {#if st.detailLoading || !DetailContent}
      <div class="servant-info-loading">
        {tr("servantInfo.loading", { name: (baseServant && baseServant.name) || "" })}
      </div>
    {:else}
      <DetailContent {displayName} {bodyEl} />
    {/if}
  </div>
</Modal>
