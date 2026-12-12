import { IMAGE_VERSION } from "./constants.js";
import { getLanguage, onLanguageChange, resolveCeName, t } from "./i18n.js";
import { ServantData, fetchJsonWithRetry } from "./data.js";
import { assetUrl, dataUrl } from "./asset-url.js";
import { DOMFactory } from "./presentation.js";
import { ModalFocus, bindModalScrollLock, cancelModalReveal, revealModalWithStyles } from "./selectors/modal-a11y.js";

/* ============================================
   GAME UPDATES CHANGELOG MODAL (lazy)
   ============================================ */

/* The navbar bell opens a dialog over the sync-generated public/data/changelog.json. Nothing here
   runs before that click: the module is import()ed on demand, the JSON is fetched then, and the
   nodes are all built with DOMFactory (no HTML sink, so the Trusted Types policy stays a
   passthrough). */
/* Four row badges fold the six entry types: both rank-up kinds share one, and a new servant and a
   new Bond Gain CE share "New". */
const BADGE = {
  new_servant: "new",
  new_ce: "new",
  skill_upgrade: "rankup",
  np_upgrade: "rankup",
  new_event: "event",
  new_costume: "dress",
};

/* An event entry may carry its Gold-tier shop currency icon ("event_shop/item_<id>.webp", written by
   the builder). Anything else — absent, a different shape, a path out of public/event_shop — keeps
   the seasonal teapot, so a hostile or stale value can never point the <img> off the asset tree. */
const EVENT_ICON_RE = /^event_shop\/[A-Za-z0-9_.-]+\.webp$/;
const EVENT_FALLBACK_ICON = "icons/teapot.webp";

let _refs = null;
let _unsubscribeLang = null;
let _onNavigate = null;
let _log = null;
let _loadFailed = false;
let _ceData = null;
let _dataPromise = null;
let _dateFormat = null;
let _dateFormatLang = "";

/* The dot's invariant, mirrored by main.js's boot hook: the changelog is unread while the ts baked
   into <html data-changelog-ts> is newer than the ts of the last open, which is persisted under
   CHANGELOG_SEEN_KEY. Pure so the tests can pin it without the entry module. */
export function shouldShowUnreadBadge(latestTs, seenTs) {
  return Number(latestTs) > Number(seenTs);
}

/* Entries are already newest-first from the builder, so a run of equal local dates is one group. */
export function groupEntriesByDate(entries) {
  const groups = [];
  for (const entry of entries || []) {
    const key = localDateKey(entry.ts);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else groups.push({ key, ts: entry.ts, entries: [entry] });
  }
  return groups;
}

function localDateKey(ts) {
  const d = new Date(ts * 1000);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDate(ts) {
  const lang = getLanguage();
  if (!_dateFormat || _dateFormatLang !== lang) {
    _dateFormatLang = lang;
    _dateFormat = new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  return _dateFormat.format(new Date(ts * 1000));
}

function servantName(svtId) {
  return ServantData.getServant(String(svtId))?.name || `Servant ${svtId}`;
}

function ceName(ceId) {
  return resolveCeName(ceId, _ceData?.[ceId]?.name || "") || `CE ${ceId}`;
}

function entryTitle(entry) {
  switch (entry.type) {
    case "new_ce":
      return ceName(entry.ceId);
    case "new_event":
      return entry.eventName || `Event ${entry.eventId}`;
    default:
      return servantName(entry.svtId);
  }
}

function entrySubtitle(entry) {
  switch (entry.type) {
    case "skill_upgrade":
      return t("changelog.sub.skillUpgrade", { slot: entry.slot });
    case "np_upgrade":
      return t("changelog.sub.npUpgrade");
    case "new_costume":
      return t("changelog.sub.newCostume");
    case "new_ce":
      return t("changelog.sub.newCe");
    case "new_event":
      return t("changelog.sub.newEvent");
    default:
      return "";
  }
}

/* The servant's own portrait, the fallback when its Spiritron Dress art is missing. */
function servantPortrait(svtId) {
  return assetUrl(ServantData.getServant(String(svtId))?.image || `servants/${svtId}/000.webp?v=${IMAGE_VERSION}`);
}

/* A Spiritron Dress row shows the dress art (``servants/<svtId>/c_<costumeId>.webp``); ``null`` when
   the entry carries no usable costumeId, so the caller falls back to the servant portrait. */
function costumeThumbUrl(entry) {
  const costumeId = Number(entry.costumeId);
  if (entry.type !== "new_costume" || !Number.isFinite(costumeId) || costumeId <= 0) return null;
  return assetUrl(`servants/${entry.svtId}/c_${costumeId}.webp?v=${IMAGE_VERSION}`);
}

function entryThumb(entry) {
  if (entry.type === "new_ce") return assetUrl(`craft_essences/${entry.ceId}.webp?v=${IMAGE_VERSION}`);
  if (entry.type === "new_event") {
    const icon = typeof entry.eventIcon === "string" && EVENT_ICON_RE.test(entry.eventIcon) ? entry.eventIcon : null;
    return icon ? assetUrl(`${icon}?v=${IMAGE_VERSION}`) : assetUrl(EVENT_FALLBACK_ICON);
  }
  return costumeThumbUrl(entry) || servantPortrait(entry.svtId);
}

/* The region code shown before a new-event row's name. */
function buildServerBadge(server) {
  const code = String(server || "JP").toUpperCase();
  const badge = DOMFactory.el("span", ["changelog-server-badge", `changelog-server-badge--${code.toLowerCase()}`]);
  badge.textContent = code;
  return badge;
}

function close() {
  if (!_refs) return;
  /* Drop a pending stylesheet reveal, so a close during the lazy 05-modals.css load cannot reopen it. */
  cancelModalReveal(_refs.modal);
  _refs.modal.classList.remove("open");
  ModalFocus.close(_refs.modal);
  /* Release the rows and their thumbnails while hidden; openChangelogModal re-renders on open. */
  _refs.body.replaceChildren();
}

function buildModal() {
  const modal = DOMFactory.el("div", "servant-modal", {
    id: "changelogModal",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "changelogModalTitle",
  });
  const content = DOMFactory.el("div", "servant-modal-content");
  const header = DOMFactory.el("div", "servant-modal-header");
  const title = DOMFactory.el("div", "changelog-title");
  const titleText = DOMFactory.el("span", null, { id: "changelogModalTitle" });
  const pill = DOMFactory.el("span", "changelog-pill");
  title.append(titleText, pill);

  const closeBtn = DOMFactory.el("button", "servant-modal-close", {
    id: "changelogModalClose",
    type: "button",
    "aria-label": t("filter.close"),
    "data-i18n-aria-label": "filter.close",
  });
  closeBtn.textContent = "\u2715";
  header.append(title, closeBtn);

  const body = DOMFactory.el("div", "changelog-body");
  content.append(header, body);
  modal.append(content);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  closeBtn.addEventListener("click", close);
  bindModalScrollLock(modal);
  /* Capture, so this runs before the servant detail modal's own bubble-phase Escape handler has a
     chance to pop itself off ModalFocus: while a detail modal is stacked above, this one is not the
     top and must stay open. */
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && modal.classList.contains("open") && ModalFocus.isTop(modal)) close();
    },
    { capture: true },
  );
  document.body.append(modal);
  return { modal, titleText, pill, body };
}

function syncLabels() {
  _refs.titleText.textContent = t("changelog.title");
  _refs.pill.textContent = t("changelog.last90Days");
}

function renderStatus(message) {
  const empty = DOMFactory.el("div", "changelog-empty");
  empty.textContent = message;
  _refs.body.replaceChildren(empty);
}

function buildRow(entry) {
  const row = DOMFactory.el("button", "changelog-row", { type: "button" });
  const thumb = DOMFactory.createLazyImg(entryThumb(entry), "changelog-row__thumb", {
    alt: "",
    width: 48,
    height: 48,
  });
  if (entry.type === "new_event") {
    // One-shot: an older event whose icon 404s falls back to the teapot, never a broken image.
    thumb.onerror = () => {
      thumb.onerror = null;
      thumb.src = assetUrl(EVENT_FALLBACK_ICON);
    };
  } else if (costumeThumbUrl(entry)) {
    // One-shot: a dress whose art 404s falls back to the servant's base portrait.
    thumb.onerror = () => {
      thumb.onerror = null;
      thumb.src = servantPortrait(entry.svtId);
    };
  }
  const main = DOMFactory.el("div", "changelog-row__main");
  const title = DOMFactory.el("div", "changelog-row__title");
  if (entry.type === "new_event") {
    title.append(buildServerBadge(entry.server));
    const name = DOMFactory.el("span", "changelog-row__name");
    name.textContent = entryTitle(entry);
    title.append(name);
  } else {
    title.textContent = entryTitle(entry);
  }
  main.append(title);
  const sub = entrySubtitle(entry);
  if (sub) {
    const subEl = DOMFactory.el("div", "changelog-row__sub");
    subEl.textContent = sub;
    main.append(subEl);
  }
  const badgeKey = BADGE[entry.type] || "new";
  const badge = DOMFactory.el("span", ["changelog-badge", `changelog-badge--${badgeKey}`]);
  badge.textContent = t(`changelog.badge.${badgeKey}`);
  const chevron = DOMFactory.el("span", "changelog-row__chevron", { "aria-hidden": "true" });
  chevron.textContent = "\u203a";
  row.append(thumb, main, badge, chevron);
  row.addEventListener("click", () => {
    /* A servant row opens the Servant Info detail modal on top of this one, so it stays open and hands
       the row along for focus restoration. CE and event rows navigate away instead, so they close. */
    const keepsChangelogOpen = entry.type !== "new_ce" && entry.type !== "new_event";
    if (!keepsChangelogOpen) close();
    if (_onNavigate) _onNavigate(entry, row);
  });
  return row;
}

function renderBody() {
  if (!_log) return;
  const entries = _log.entries || [];
  if (entries.length === 0) {
    renderStatus(t("changelog.empty"));
    return;
  }
  const nodes = [];
  for (const group of groupEntriesByDate(entries)) {
    const header = DOMFactory.el("div", "changelog-date-header");
    header.textContent = formatDate(group.ts);
    nodes.push(header);
    for (const entry of group.entries) nodes.push(buildRow(entry));
  }
  _refs.body.replaceChildren(...nodes);
}

function loadData() {
  if (_dataPromise) return _dataPromise;
  // shortcut: the changelog rides the manifest's ?v= cache-buster but is not itself hashed, so a
  // sync between two builds can serve the previous log until the manifest version moves.
  const promise = Promise.all([
    fetchJsonWithRetry(dataUrl("data/changelog.json")),
    ServantData.loadIndex().catch(() => null),
    import("./data/craft_essences.js").catch(() => null),
  ]).then(([log, , ceModule]) => {
    _ceData = (ceModule && ceModule.CE_DATA) || null;
    return log;
  });
  _dataPromise = promise;
  promise.catch(() => {
    if (_dataPromise === promise) _dataPromise = null;
  });
  return promise;
}

export function openChangelogModal({ onNavigate } = {}) {
  _onNavigate = typeof onNavigate === "function" ? onNavigate : null;
  _loadFailed = false;
  if (!_refs) {
    _refs = buildModal();
    _unsubscribeLang = onLanguageChange(() => {
      syncLabels();
      if (_refs.modal.classList.contains("open")) renderBody();
    });
  }
  syncLabels();
  revealModalWithStyles(_refs.modal, () => {
    _refs.modal.classList.add("open");
    /* Cold cache: the log can arrive before the lazy stylesheet reveal lands, so render here too —
       otherwise the modal would open blank. Cached reopen renders only here. */
    if (_log) renderBody();
    else if (_loadFailed) renderStatus(t("changelog.loadError"));
    ModalFocus.open(_refs.modal);
  });

  if (_log) return Promise.resolve();
  return loadData()
    .then((log) => {
      _log = log;
      if (_refs?.modal.classList.contains("open")) renderBody();
    })
    .catch(() => {
      _loadFailed = true;
      if (_refs?.modal.classList.contains("open")) renderStatus(t("changelog.loadError"));
    });
}

/* Only the tests reach in: the modal lives for the page's lifetime, so there is no teardown path
   for it in the app itself. */
export function _unsubscribeChangelogForTest() {
  if (_unsubscribeLang) _unsubscribeLang();
  _unsubscribeLang = null;
}
