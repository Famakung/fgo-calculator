/* Event Shop lazy entry point — loaded on demand via import() */
import { EventShop } from "./domain.js";
import { App } from "./event-shop.js";
import { EventPlanner } from "./event-planner.js";
import { configureEventShopModal } from "./event-shop-modal-loader.js";
import { DOMFactory } from "./presentation.js";

const NO_EVENT_OPTION = "No active event";
let _initialized = false;

export async function initEvent() {
  if (_initialized) return;
  _initialized = true;
  /* The modal edits a draft of the selected event's plan and commits it whole: applyRequires
     persists, refreshNeeds folds the new totals into the tier cards (event mode only). Planner is
     inited before App so App.init already reads the loaded plan. */
  configureEventShopModal({
    itemsOf: (currencyId) => EventPlanner.itemsFor(currencyId),
    requiresOf: () => EventPlanner.activePlan().requires,
    currenciesOf: () => EventPlanner.currenciesForActive(),
    onCommit: (draft) => {
      EventPlanner.applyRequires(draft);
      App.refreshNeeds();
    },
  });
  await EventPlanner.initAsync();
  App.init();
  bindServerSelect();
  bindEventSelect();
  bindQuestTypeSelect();
}

function bindServerSelect() {
  const select = document.getElementById("eventServerSelect");
  if (!select) return;
  select.value = EventPlanner.server();
  select.addEventListener("change", async () => {
    if (!(await switchServer(select.value))) {
      select.value = EventPlanner.server();
    }
  });
}

/* Switch the active server and repopulate the event picker. Returns false when the switch failed,
   so the caller can restore the picker to the active server. */
async function switchServer(server) {
  App.flushPlanBoxes();
  if (!(await EventPlanner.setServerAsync(server))) return false;
  const eventSelect = document.getElementById("eventSelect");
  if (eventSelect) {
    populateEventOptions(eventSelect, EventPlanner.events(), EventPlanner.state.selectedEventId);
  }
  syncQuestTypeSelect();
  App.rehydrate();
  return true;
}

/* Changelog navigation: a new-event row can belong to another region, so switch the server picker
   first (repopulating the event list) and only then select the row's event. */
export async function selectEventByServer(server, eventId) {
  const target = String(server || "JP").toUpperCase();
  const serverSelect = document.getElementById("eventServerSelect");
  if (serverSelect && target !== EventPlanner.server()) {
    serverSelect.value = target;
    if (!(await switchServer(target))) serverSelect.value = EventPlanner.server();
  }
  const eventSelect = document.getElementById("eventSelect");
  if (!eventSelect) return;
  const value = String(eventId);
  if (!eventSelect.querySelector(`option[value="${value}"]`)) return;
  eventSelect.value = value;
  eventSelect.dispatchEvent(new Event("change"));
}

/* Event Select card (Amendment G): the options are the snapshot list, and the change handler runs a
   full re-hydration because the tier cards, farm cards and plan all belong to the chosen event.
   One event still shows the card — the user asked for the picker to be there either way. */
function bindEventSelect() {
  const select = document.getElementById("eventSelect");
  if (!select) return;
  populateEventOptions(select, EventPlanner.events(), EventPlanner.state.selectedEventId);
  select.addEventListener("change", async () => {
    /* Flush first, while the old event is still active and the boxes hold the typed figures. */
    App.flushPlanBoxes();
    if (!(await EventPlanner.selectAsync(Number(select.value)))) {
      select.value = EventPlanner.state.selectedEventId === null ? "" : String(EventPlanner.state.selectedEventId);
      return;
    }
    syncQuestTypeSelect();
    App.rehydrate();
  });
}

function bindQuestTypeSelect() {
  const select = document.getElementById("questTypeSelect");
  if (!select) return;
  syncQuestTypeSelect(select);
  select.addEventListener("change", () => {
    App.flushPlanBoxes();
    EventPlanner.setQuestType(select.value);
    syncQuestTypeSelect(select);
    App.onFarmQuestChanged();
  });
}

function syncQuestTypeSelect(select = document.getElementById("questTypeSelect")) {
  if (!select) return;
  const event = EventPlanner.activeEvent();
  const hasRaids = EventShop.hasAvailableRaids(event);
  select.disabled = !hasRaids;
  select.tabIndex = hasRaids ? 0 : -1;
  const raidOption = select.querySelector('option[value="raid"]');
  if (raidOption) raidOption.disabled = !hasRaids;
  select.value = hasRaids ? EventPlanner.questType() : "free";
}

function populateEventOptions(select, events, selectedEventId) {
  if (events.length === 0) {
    select.replaceChildren(buildDisabledOption());
    select.disabled = true;
    select.tabIndex = -1;
    return;
  }
  select.disabled = false;
  select.tabIndex = 0;
  select.replaceChildren(...events.map(buildOption));
  select.value = String(selectedEventId);
}

function buildOption(snapshot) {
  const option = DOMFactory.el("option", null, { value: String(snapshot.event.id) });
  option.textContent = eventLabel(snapshot.event);
  return option;
}

function buildDisabledOption() {
  const option = DOMFactory.el("option", null, { value: "", disabled: "disabled" });
  option.textContent = NO_EVENT_OPTION;
  return option;
}

/* Event names carry the line break the JP banner art uses; a <select> option is one line.
   Amendment L1 adds the start month/year to every option so a past event reads as history ("·
   Oct 2025"), not as the live shop — the window is displayed in Asia/Tokyo like the rest of the
   event chrome. */
const START_MONTH_FORMAT = new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "Asia/Tokyo" });

function eventLabel(event) {
  const name = (event.shortName || event.name || String(event.id)).replace(/[\r\n]+/g, " ").trim();
  const started = event.startedAt ? ` \u00b7 ${START_MONTH_FORMAT.format(new Date(event.startedAt * 1000))}` : "";
  return name + started;
}
