<script lang="ts">
  import type { Component } from "svelte";
  import { appState } from "#stores/app.svelte";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import EventSelectorCard from "./EventSelectorCard.svelte";
  import DropRatesCard from "./DropRatesCard.svelte";
  import ShopRequirementsCard from "./ShopRequirementsCard.svelte";
  import FarmResultsCard from "./FarmResultsCard.svelte";
  import { observeEventPanelResize } from "./sliding-names";
  import "../../../styles/03-event-shop.css";

  /* The shop-item editor modal is only needed once a currency's edit button opens it. */
  let EventShop: Component | null = $state(null);
  let eventShopLoading = false;
  $effect(() => {
    if (eventPlannerState.shopModalCurrencyId !== null && !EventShop && !eventShopLoading) {
      eventShopLoading = true;
      void import("./EventShopModal.svelte")
        .then((m) => {
          EventShop = m.default;
        })
        .catch((e) => {
          console.warn("EventShopModal failed to load", e);
          eventPlannerState.closeShopModal();
        })
        .finally(() => {
          eventShopLoading = false;
        });
    }
  });

  /* The event index loads once; the sliding-name re-measure watches the tab panel, which gains
     layout only when this tab is revealed (the names measure as fitting while it is display:none). */
  $effect(() => {
    if (!appState.clientReady) return;
    if (appState.activeTab !== "event" && appState.pendingNav?.type !== "event") return;
    void eventPlannerState.initAsync();
    return observeEventPanelResize(document.getElementById("panel-event"));
  });

  /* Changelog navigation: a new-event row can belong to another region, so switch the server first
     (which repopulates the event list) and only then select the row's event. */
  $effect(() => {
    const nav = appState.pendingNav;
    if (nav?.type !== "event") return;
    appState.clearPendingNav();
    void eventPlannerState.selectEventByServer(nav.server, nav.eventId);
  });
</script>

<EventSelectorCard />
<DropRatesCard />
<ShopRequirementsCard />
<FarmResultsCard />
{#if EventShop}
  <EventShop />
{/if}
