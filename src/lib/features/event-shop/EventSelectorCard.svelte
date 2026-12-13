<script lang="ts">
  import { EVENT_SERVERS } from "#core/constants";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import { tr } from "#stores/app.svelte";

  /* Event names carry the line break the JP banner art uses; a <select> option is one line. The
     start month/year is appended so a past event reads as history ("· Oct 2025"), in Asia/Tokyo. */
  const START_MONTH_FORMAT = new Intl.DateTimeFormat("en", {
    month: "short",
    year: "numeric",
    timeZone: "Asia/Tokyo",
  });

  function eventLabel(event: any): string {
    const name = (event.shortName || event.name || String(event.id)).replace(/[\r\n]+/g, " ").trim();
    const started = event.startedAt ? ` \u00b7 ${START_MONTH_FORMAT.format(new Date(event.startedAt * 1000))}` : "";
    return name + started;
  }

  const events = $derived(eventPlannerState.events());
  const hasRaids = $derived(Boolean(eventPlannerState.activeEvent()) && eventPlannerState.questTypeCapable());

  async function onServerChange(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    if (!(await eventPlannerState.setServerAsync(select.value))) {
      select.value = eventPlannerState.server();
      return;
    }
    eventPlannerState.resetResults();
  }

  async function onEventChange(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    if (!(await eventPlannerState.selectAsync(Number(select.value)))) {
      select.value = eventPlannerState.selectedEventId === null ? "" : String(eventPlannerState.selectedEventId);
      return;
    }
    eventPlannerState.resetResults();
  }

  function onQuestTypeChange(e: Event) {
    eventPlannerState.setQuestType((e.currentTarget as HTMLSelectElement).value);
    eventPlannerState.resetResults();
  }
</script>

<div class="card" id="eventSelectCard">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.selectEvent">{tr("eventShop.selectEvent")}</div>
    <div class="input-row">
      <label class="input-label" for="eventServerSelect" data-i18n="eventShop.server">{tr("eventShop.server")}</label>
      <select class="select-field" id="eventServerSelect" value={eventPlannerState.server()} onchange={onServerChange}>
        {#each EVENT_SERVERS as server (server)}
          <option value={server}>{server}</option>
        {/each}
      </select>
    </div>
    <div class="input-row">
      <label class="input-label" for="eventSelect" data-i18n="eventShop.event">{tr("eventShop.event")}</label>
      <select
        class="select-field"
        id="eventSelect"
        disabled={events.length === 0}
        tabindex={events.length === 0 ? -1 : 0}
        value={eventPlannerState.selectedEventId === null ? "" : String(eventPlannerState.selectedEventId)}
        onchange={onEventChange}
      >
        {#if events.length === 0}
          {#if !eventPlannerState.indexAttempted || eventPlannerState.loadingIndex}
            <option value="" disabled>&nbsp;</option>
          {:else}
            <option value="" disabled data-i18n="eventShop.noActiveEvent">{tr("eventShop.noActiveEvent")}</option>
          {/if}
        {:else}
          {#each events as snap (snap.event.id)}
            <option value={String(snap.event.id)}>{eventLabel(snap.event)}</option>
          {/each}
        {/if}
      </select>
    </div>
    <div class="input-row">
      <label class="input-label" for="questTypeSelect" data-i18n="eventShop.quest">{tr("eventShop.quest")}</label>
      <select
        class="select-field"
        id="questTypeSelect"
        disabled={!hasRaids}
        tabindex={hasRaids ? 0 : -1}
        value={hasRaids ? eventPlannerState.questType() : "free"}
        onchange={onQuestTypeChange}
      >
        <option value="free" data-i18n="eventShop.freeQuest">{tr("eventShop.freeQuest")}</option>
        <option value="raid" disabled={!hasRaids} data-i18n="eventShop.raidBoss">{tr("eventShop.raidBoss")}</option>
      </select>
    </div>
  </div>
</div>
