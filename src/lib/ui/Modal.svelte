<script lang="ts">
  import type { Snippet } from "svelte";
  import { bindModalScrollLock, modalStack } from "$stores/modal-stack.svelte";

  const {
    open,
    id,
    labelledBy,
    onClose,
    openerEl = null,
    restoreFocus = true,
    contentClass = "",
    modalClass = "",
    children,
  }: {
    open: boolean;
    id: string;
    labelledBy: string;
    onClose: () => void;
    openerEl?: HTMLElement | null;
    restoreFocus?: boolean;
    contentClass?: string;
    modalClass?: string;
    children: Snippet;
  } = $props();

  let modalEl = $state<HTMLDivElement | null>(null);

  /* The dialog element exists only while `open`, so `{#if}` gives every hidden modal zero DOM nodes.
     Registration with the focus stack and the background scroll lock both live in this one effect,
     and its cleanup undoes them in the right order. */
  $effect(() => {
    if (!open || !modalEl) return;
    const el = modalEl;
    const opener =
      openerEl ?? (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
    const unbindScroll = bindModalScrollLock(el);
    modalStack.open({ id, el, openerEl: opener, onClose });
    return () => {
      unbindScroll();
      modalStack.close(id, { restoreFocus });
    };
  });

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === modalEl) onClose();
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class={`servant-modal open ${modalClass}`.trim()}
    {id}
    role="dialog"
    aria-modal="true"
    aria-labelledby={labelledBy}
    tabindex="-1"
    bind:this={modalEl}
    onclick={handleBackdropClick}
  >
    <div class={`servant-modal-content ${contentClass}`.trim()}>
      {@render children()}
    </div>
  </div>
{/if}
