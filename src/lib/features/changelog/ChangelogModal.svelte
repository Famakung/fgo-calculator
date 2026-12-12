<script lang="ts">
  import Modal from "$ui/Modal.svelte";
  import { appState, tr } from "$stores/app.svelte";
  import { fetchJsonWithRetry, ServantData, getDataVersion } from "$stores/data.svelte";
  import { getCeLocaleVersion } from "$stores/ce-data.svelte";
  import { assetUrl, dataUrl } from "$core/asset-url";
  import { IMAGE_VERSION } from "$core/constants";
  import { getLanguage, resolveCeName } from "$core/i18n";

  interface ChangelogEntry {
    type: string;
    ts: number;
    svtId?: string | number;
    ceId?: string | number;
    costumeId?: string | number;
    eventId?: number;
    eventName?: string;
    eventIcon?: string;
    server?: string;
    slot?: string | number;
  }

  /* Four row badges fold the six entry types: both rank-up kinds share one, and a new servant and a
     new Bond Gain CE share "New". */
  const BADGE: Record<string, string> = {
    new_servant: "new",
    new_ce: "new",
    skill_upgrade: "rankup",
    np_upgrade: "rankup",
    new_event: "event",
    new_costume: "dress",
  };

  /* An event entry may carry its Gold-tier shop currency icon; anything else keeps the seasonal teapot,
     so a hostile or stale value can never point the <img> off the asset tree. */
  const EVENT_ICON_RE = /^event_shop\/[A-Za-z0-9_.-]+\.webp$/;
  const EVENT_FALLBACK_ICON = "icons/teapot.webp";

  let entries = $state<ChangelogEntry[] | null>(null);
  let loadFailed = $state(false);
  let ceData: Record<string, { name?: string }> | null = null;
  let started = false;

  let dateFormat: Intl.DateTimeFormat | null = null;
  let dateFormatLang = "";

  function formatDate(ts: number): string {
    const lang = getLanguage();
    if (!dateFormat || dateFormatLang !== lang) {
      dateFormatLang = lang;
      dateFormat = new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    }
    return dateFormat.format(new Date(ts * 1000));
  }

  function localDateKey(ts: number): string {
    const d = new Date(ts * 1000);
    const month = String(d.getMonth() + 1).padStart(2, "0");
    return `${d.getFullYear()}-${month}-${String(d.getDate()).padStart(2, "0")}`;
  }

  /* Entries are already newest-first from the builder, so a run of equal local dates is one group. */
  function groupEntriesByDate(list: ChangelogEntry[]): { key: string; ts: number; entries: ChangelogEntry[] }[] {
    const groups: { key: string; ts: number; entries: ChangelogEntry[] }[] = [];
    for (const entry of list) {
      const key = localDateKey(entry.ts);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.entries.push(entry);
      else groups.push({ key, ts: entry.ts, entries: [entry] });
    }
    return groups;
  }

  const localeTick = $derived(appState.langVersion + getDataVersion() + getCeLocaleVersion());

  const groups = $derived.by(() => {
    void localeTick;
    return groupEntriesByDate(entries || []);
  });

  function servantName(svtId: ChangelogEntry["svtId"]): string {
    return ServantData.getServant(String(svtId))?.name || `Servant ${svtId}`;
  }

  function ceName(ceId: ChangelogEntry["ceId"]): string {
    return resolveCeName(ceId, ceData?.[String(ceId)]?.name || "") || `CE ${ceId}`;
  }

  function entryTitle(entry: ChangelogEntry): string {
    if (entry.type === "new_ce") return ceName(entry.ceId);
    if (entry.type === "new_event") return entry.eventName || `Event ${entry.eventId}`;
    return servantName(entry.svtId);
  }

  function entrySubtitle(entry: ChangelogEntry): string {
    switch (entry.type) {
      case "skill_upgrade":
        return tr("changelog.sub.skillUpgrade", { slot: entry.slot ?? "" });
      case "np_upgrade":
        return tr("changelog.sub.npUpgrade");
      case "new_costume":
        return tr("changelog.sub.newCostume");
      case "new_ce":
        return tr("changelog.sub.newCe");
      case "new_event":
        return tr("changelog.sub.newEvent");
      default:
        return "";
    }
  }

  function servantPortrait(svtId: ChangelogEntry["svtId"]): string {
    return assetUrl(ServantData.getServant(String(svtId))?.image || `servants/${svtId}/000.webp?v=${IMAGE_VERSION}`);
  }

  /* A Spiritron Dress row shows the dress art; null when the entry carries no usable costumeId. */
  function costumeThumbUrl(entry: ChangelogEntry): string | null {
    const costumeId = Number(entry.costumeId);
    if (entry.type !== "new_costume" || !Number.isFinite(costumeId) || costumeId <= 0) return null;
    return assetUrl(`servants/${entry.svtId}/c_${costumeId}.webp?v=${IMAGE_VERSION}`);
  }

  function entryThumb(entry: ChangelogEntry): string {
    if (entry.type === "new_ce") return assetUrl(`craft_essences/${entry.ceId}.webp?v=${IMAGE_VERSION}`);
    if (entry.type === "new_event") {
      const icon = typeof entry.eventIcon === "string" && EVENT_ICON_RE.test(entry.eventIcon) ? entry.eventIcon : null;
      return icon ? assetUrl(`${icon}?v=${IMAGE_VERSION}`) : assetUrl(EVENT_FALLBACK_ICON);
    }
    return costumeThumbUrl(entry) || servantPortrait(entry.svtId);
  }

  function onThumbError(e: Event, entry: ChangelogEntry) {
    const img = e.currentTarget as HTMLImageElement;
    img.onerror = null;
    if (img.dataset.fallbackApplied === "1") return;
    img.dataset.fallbackApplied = "1";
    if (entry.type === "new_event") img.src = assetUrl(EVENT_FALLBACK_ICON);
    else if (costumeThumbUrl(entry)) img.src = servantPortrait(entry.svtId);
  }

  function serverCode(server?: string): string {
    return String(server || "JP").toUpperCase();
  }

  async function ensureLoaded() {
    if (started) return;
    started = true;
    loadFailed = false;
    try {
      const [log, , ceModule] = await Promise.all([
        fetchJsonWithRetry(dataUrl("data/changelog.json")),
        ServantData.loadIndex().catch(() => null),
        import("$data/craft_essences.js").catch(() => null),
      ]);
      ceData = (ceModule as { CE_DATA?: Record<string, { name?: string }> } | null)?.CE_DATA || null;
      entries = (log?.entries as ChangelogEntry[]) || [];
    } catch {
      loadFailed = true;
      started = false;
    }
  }

  $effect(() => {
    if (appState.changelogOpen) void ensureLoaded();
  });
</script>

<Modal
  open={appState.changelogOpen}
  id="changelogModal"
  labelledBy="changelogModalTitle"
  onClose={() => appState.closeChangelog()}
>
  <div class="servant-modal-header">
    <div class="changelog-title">
      <span id="changelogModalTitle">{tr("changelog.title")}</span>
      <span class="changelog-pill">{tr("changelog.last90Days")}</span>
    </div>
    <button
      class="servant-modal-close"
      id="changelogModalClose"
      type="button"
      aria-label={tr("filter.close")}
      data-i18n-aria-label="filter.close"
      onclick={() => appState.closeChangelog()}
    >
      ✕
    </button>
  </div>
  <div class="changelog-body">
    {#if loadFailed}
      <div class="changelog-empty">{tr("changelog.loadError")}</div>
    {:else if entries && entries.length === 0}
      <div class="changelog-empty">{tr("changelog.empty")}</div>
    {:else}
      {#each groups as group (group.key + ":" + localeTick)}
        <div class="changelog-date-header">{formatDate(group.ts)}</div>
        {#each group.entries as entry, i (`${group.key}-${i}-${localeTick}`)}
          {@const badgeKey = BADGE[entry.type] || "new"}
          <button
            class="changelog-row"
            type="button"
            onclick={(e) => appState.navigateFromChangelog(entry, e.currentTarget as HTMLElement)}
          >
            <img
              class="changelog-row__thumb"
              src={entryThumb(entry)}
              alt=""
              width="48"
              height="48"
              loading="lazy"
              decoding="async"
              onerror={entry.type === "new_event" || costumeThumbUrl(entry) ? (e) => onThumbError(e, entry) : undefined}
            />
            <div class="changelog-row__main">
              <div class="changelog-row__title">
                {#if entry.type === "new_event"}
                  <span
                    class={`changelog-server-badge changelog-server-badge--${serverCode(entry.server).toLowerCase()}`}
                  >
                    {serverCode(entry.server)}
                  </span>
                  <span class="changelog-row__name">{entryTitle(entry)}</span>
                {:else}
                  {entryTitle(entry)}
                {/if}
              </div>
              {#if entrySubtitle(entry)}
                <div class="changelog-row__sub">{entrySubtitle(entry)}</div>
              {/if}
            </div>
            <span class={`changelog-badge changelog-badge--${badgeKey}`}>{tr(`changelog.badge.${badgeKey}`)}</span>
            <span class="changelog-row__chevron" aria-hidden="true">›</span>
          </button>
        {/each}
      {/each}
    {/if}
  </div>
</Modal>
