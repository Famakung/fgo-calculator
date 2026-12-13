<script lang="ts">
  import { appState, tr, type TabId } from "#stores/app.svelte";

  const TABS: { id: TabId; key: string }[] = [
    { id: "servantinfo", key: "nav.tab.servantinfo" },
    { id: "cefilter", key: "nav.tab.cefilter" },
    { id: "bond", key: "nav.tab.bond" },
    { id: "event", key: "nav.tab.event" },
  ];

  let menuOpen = $state(false);
  let navEl = $state<HTMLElement | null>(null);
  let hamburgerEl = $state<HTMLElement | null>(null);
  let dropdownEl = $state<HTMLElement | null>(null);

  /* Closing the mobile dropdown hands focus back to the hamburger when focus was inside it. */
  function closeMenu() {
    if (!menuOpen) return;
    if (dropdownEl && dropdownEl.contains(document.activeElement)) hamburgerEl?.focus();
    menuOpen = false;
  }

  function selectTab(tab: TabId) {
    appState.setTab(tab);
    closeMenu();
  }

  /* Roving tabindex: one tab stop for the tablist, arrows / Home / End move between tabs. */
  function onTabKey(e: KeyboardEvent, index: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next =
      e.key === "ArrowRight"
        ? (index + 1) % TABS.length
        : e.key === "ArrowLeft"
          ? (index - 1 + TABS.length) % TABS.length
          : e.key === "Home"
            ? 0
            : TABS.length - 1;
    appState.setTab(TABS[next].id);
    document.getElementById(`tab-${TABS[next].id}`)?.focus();
  }

  /* The mobile dropdown closes on any click outside the navbar, on Escape, and when crossing to desktop. */
  $effect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (navEl && !navEl.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    const mql = window.matchMedia("(min-width: 940px)");
    const onMedia = (e: MediaQueryListEvent) => {
      if (e.matches) closeMenu();
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    mql.addEventListener("change", onMedia);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
      mql.removeEventListener("change", onMedia);
    };
  });
</script>

{#snippet themeToggleBtn(withId: boolean)}
  <button
    class="theme-toggle"
    id={withId ? "themeToggle" : undefined}
    type="button"
    aria-label={tr("nav.toggleDarkMode")}
    data-i18n-aria-label="nav.toggleDarkMode"
    aria-pressed={appState.theme === "dark"}
    onclick={() => appState.toggleTheme()}
  >
    <svg
      class="theme-toggle-icon theme-toggle-icon--sun"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4"></circle>
      <path
        d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
      ></path>
    </svg>
    <svg
      class="theme-toggle-icon theme-toggle-icon--moon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
    </svg>
  </button>
{/snippet}

{#snippet langToggleGroup(withId: boolean)}
  <div
    class="lang-toggle"
    id={withId ? "langToggle" : undefined}
    role="group"
    aria-label={tr("nav.switchLang")}
    data-i18n-aria-label="nav.switchLang"
  >
    <button
      class="lang-toggle-btn"
      type="button"
      data-lang-btn="en"
      aria-pressed={appState.lang === "en"}
      onclick={() => appState.setLang("en")}
    >
      EN
    </button>
    <button
      class="lang-toggle-btn"
      type="button"
      data-lang-btn="th"
      aria-pressed={appState.lang === "th"}
      onclick={() => appState.setLang("th")}
    >
      TH
    </button>
  </div>
{/snippet}

<nav class="navbar" bind:this={navEl}>
  <span class="navbar-title">{tr("nav.title")}</span>
  <div class="navbar-controls-desktop">
    {@render themeToggleBtn(true)}
    {@render langToggleGroup(true)}
  </div>
  <button
    class="changelog-toggle"
    id="changelogToggle"
    type="button"
    aria-label={tr("nav.changelog")}
    data-i18n-aria-label="nav.changelog"
    aria-haspopup="dialog"
    onclick={() => {
      closeMenu();
      appState.openChangelog();
    }}
  >
    <svg
      class="changelog-toggle-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>
      <path d="M3 3v5h5"></path>
      <path d="M12 7v5l3 2"></path>
    </svg>
    <span class="changelog-dot" id="changelogDot" hidden={!appState.changelogUnread}></span>
  </button>
  <div class="navbar-tabs" role="tablist" aria-label={tr("nav.sections")} data-i18n-aria-label="nav.sections">
    {#each TABS as tab, i (tab.id)}
      <button
        class="tab-btn"
        class:active={appState.activeTab === tab.id}
        id={`tab-${tab.id}`}
        data-tab={tab.id}
        role="tab"
        tabindex={appState.activeTab === tab.id ? 0 : -1}
        aria-selected={appState.activeTab === tab.id}
        aria-controls={`panel-${tab.id}`}
        data-i18n={tab.key}
        onclick={() => selectTab(tab.id)}
        onkeydown={(e) => onTabKey(e, i)}
      >
        {tr(tab.key)}
      </button>
    {/each}
  </div>
  <button
    class="navbar-hamburger"
    class:open={menuOpen}
    bind:this={hamburgerEl}
    type="button"
    aria-label={tr("nav.menu")}
    data-i18n-aria-label="nav.menu"
    aria-expanded={menuOpen}
    aria-controls="navbarDropdown"
    onclick={() => (menuOpen = !menuOpen)}
  >
    <span></span><span></span><span></span>
  </button>
  <div class="navbar-dropdown" class:open={menuOpen} bind:this={dropdownEl} id="navbarDropdown" aria-hidden={!menuOpen}>
    {#each TABS as tab (tab.id)}
      <button
        class="navbar-dropdown-item"
        class:active={appState.activeTab === tab.id}
        type="button"
        data-tab={tab.id}
        data-i18n={tab.key}
        onclick={() => selectTab(tab.id)}
      >
        {tr(tab.key)}
      </button>
    {/each}
    <div class="navbar-dropdown-footer">
      {@render themeToggleBtn(false)}
      {@render langToggleGroup(false)}
    </div>
  </div>
</nav>
