<script lang="ts">
  import { onMount, type Component } from "svelte";
  import type { PageData } from "./$types";
  import { resolve } from "$app/paths";
  import "../styles/00-core.css";
  import "../styles/05-modals.css";
  import Navbar from "#features/layout/Navbar.svelte";
  import ServantInfoTab from "#features/servant-info/ServantInfoTab.svelte";
  import CeFilterSkeleton from "#features/ce-filter/CeFilterSkeleton.svelte";
  import BondSkeleton from "#features/bond/BondSkeleton.svelte";
  import EventShopSkeleton from "#features/event-shop/EventShopSkeleton.svelte";
  import { appState, type TabId } from "#stores/app.svelte";
  import { setBaseUrl, setDataVersion, assetUrl } from "#core/asset-url";

  const { data }: { data: PageData } = $props();

  // Synchronous, before any child mounts: child `$effect` fetches must already see the base path
  // and data version, so these can never live in an `$effect` that runs after children.
  // `resolve("/")` yields the deploy base with a trailing slash (`base` was removed from $app/paths in 3.0).
  setBaseUrl(resolve("/"));
  // Reading the prop once at init is the point.
  // svelte-ignore state_referenced_locally
  setDataVersion(data.meta.dataVersion || "");

  const TABS: { id: TabId }[] = [{ id: "servantinfo" }, { id: "cefilter" }, { id: "bond" }, { id: "event" }];

  let Changelog: Component | null = $state(null);
  let CeFilterTab: Component | null = $state(null);
  let BondTab: Component | null = $state(null);
  let EventShopTab: Component | null = $state(null);

  let _staleRecovering = false;
  function recoverFromStaleChunk() {
    if (_staleRecovering || typeof window === "undefined") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    try {
      const last = Number(window.sessionStorage.getItem("fgo_chunk_reload_ts") || 0);
      if (Date.now() - last < 30000) return;
      window.sessionStorage.setItem("fgo_chunk_reload_ts", String(Date.now()));
    } catch (_e) {
      /* ignore */
    }
    _staleRecovering = true;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg?.waiting) {
            let reloaded = false;
            const doReload = () => {
              if (!reloaded) {
                reloaded = true;
                window.location.reload();
              }
            };
            navigator.serviceWorker.addEventListener("controllerchange", doReload, { once: true });
            reg.waiting.postMessage({ type: "SKIP_WAITING" });
            setTimeout(doReload, 400);
          } else {
            window.location.reload();
          }
        })
        .catch(() => window.location.reload());
    } else {
      window.location.reload();
    }
  }

  function registerServiceWorker() {
    window.addEventListener("vite:preloadError", (event) => {
      event.preventDefault();
      recoverFromStaleChunk();
    });
    if (import.meta.env.DEV || !("serviceWorker" in navigator)) return;
    const register = () => {
      const hadController = Boolean(navigator.serviceWorker.controller);
      // updateViaCache: "none" keeps GitHub Pages' 10-minute max-age off sw.js, so a new worker is
      // fetched on every load instead of being pinned by the browser HTTP cache.
      navigator.serviceWorker
        .register(assetUrl("sw.js"), { scope: assetUrl(""), updateViaCache: "none" })
        .catch((err) => {
          console.warn("Service worker registration failed:", err);
        });
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        () => {
          // Only an upgrade reloads: a first-ever install has no controller, and the sessionStorage
          // stamp stops a SW update and the build-id checker from double-reloading.
          if (!hadController) return;
          try {
            const last = Number(window.sessionStorage.getItem("fgo_sw_reload_ts") || 0);
            if (Date.now() - last < 10000) return;
            window.sessionStorage.setItem("fgo_sw_reload_ts", String(Date.now()));
          } catch (_e) {
            /* ignore */
          }
          window.location.reload();
        },
        { once: true },
      );
      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "FGO_STALE_CHUNK") recoverFromStaleChunk();
      });
    };
    // Hydration can land after `load` already fired, so register now rather than wait for an event
    // that will never come again.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }

  function loadCeFilterTab(onDone?: () => void) {
    if (CeFilterTab) {
      onDone?.();
      return;
    }
    loadTab(
      "cefilter",
      () => import("#features/ce-filter/CeFilterTab.svelte"),
      (c) => {
        CeFilterTab = c;
        onDone?.();
      },
      () => onDone?.(),
    );
  }

  function loadBondTab(onDone?: () => void) {
    if (BondTab) {
      onDone?.();
      return;
    }
    loadTab(
      "bond",
      () => import("#features/bond/BondTab.svelte"),
      (c) => {
        BondTab = c;
        onDone?.();
      },
      () => onDone?.(),
    );
  }

  function loadEventTab(onDone?: () => void) {
    if (EventShopTab) {
      onDone?.();
      return;
    }
    loadTab(
      "event",
      () => import("#features/event-shop/EventShopTab.svelte"),
      (c) => {
        EventShopTab = c;
        onDone?.();
      },
      () => onDone?.(),
    );
  }

  /* Shell boot runs once per page load: a theme/tab/lang change must never re-run `initClient()` or
     stack another `vite:preloadError` / service-worker listener. */
  let _inited = false;
  onMount(() => {
    if (_inited) return;
    _inited = true;
    appState.initClient();
    /* One frame after hydration (and active lazy-tab mount) so every selector has settled;
       the boot script's 1500ms timer is the fail-safe. Re-enables transitions for user clicks. */
    const w = window as unknown as { __fgoClearPreHydrate?: () => void };
    const clearPreHydrate = () => requestAnimationFrame(() => w.__fgoClearPreHydrate?.());
    if (appState.activeTab === "cefilter") loadCeFilterTab(clearPreHydrate);
    else if (appState.activeTab === "bond") loadBondTab(clearPreHydrate);
    else if (appState.activeTab === "event") loadEventTab(clearPreHydrate);
    else clearPreHydrate();
    registerServiceWorker();
  });

  /* One in-flight import per lazy module; a failure logs and clears the guard so a later visit retries. */
  const _inFlight: Record<string, boolean> = {};
  function loadTab(
    key: string,
    load: () => Promise<{ default: Component }>,
    assign: (c: Component) => void,
    onError?: () => void,
  ) {
    if (_inFlight[key]) return;
    _inFlight[key] = true;
    void load()
      .then((m) => assign(m.default))
      .catch((e) => {
        console.warn(`Failed to load ${key}:`, e);
        onError?.();
      })
      .finally(() => delete _inFlight[key]);
  }

  /* Fetch lazy tab bodies on first activation or changelog jump; their skeletons own SSR. */
  $effect(() => {
    if (!appState.clientReady) return;
    if ((appState.activeTab === "cefilter" || appState.pendingNav?.type === "ce") && !CeFilterTab) {
      loadCeFilterTab();
    }
    if (appState.activeTab === "bond" && !BondTab) {
      loadBondTab();
    }
    if ((appState.activeTab === "event" || appState.pendingNav?.type === "event") && !EventShopTab) {
      loadEventTab();
    }
  });

  /* The changelog module is fetched only the first time the bell opens it. */
  $effect(() => {
    if (appState.changelogOpen && !Changelog) {
      loadTab(
        "changelog",
        () => import("#features/changelog/ChangelogModal.svelte"),
        (c) => (Changelog = c),
        () => appState.closeChangelog(),
      );
    }
  });
</script>

<svelte:head>
  <title>FGO Calculator</title>
</svelte:head>

<div class="container">
  <Navbar />
  <main id="main-content">
    {#each TABS as tab (tab.id)}
      <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
      <section
        id={`panel-${tab.id}`}
        class="tab-panel"
        class:active={appState.activeTab === tab.id}
        role="tabpanel"
        aria-labelledby={`tab-${tab.id}`}
        hidden={appState.activeTab !== tab.id}
      >
        {#if tab.id === "servantinfo"}
          <ServantInfoTab />
        {:else if tab.id === "cefilter"}
          {#if CeFilterTab}
            <CeFilterTab />
          {:else}
            <CeFilterSkeleton />
          {/if}
        {:else if tab.id === "bond"}
          {#if BondTab}
            <BondTab />
          {:else}
            <BondSkeleton />
          {/if}
        {:else if tab.id === "event"}
          {#if EventShopTab}
            <EventShopTab />
          {:else}
            <EventShopSkeleton />
          {/if}
        {/if}
      </section>
    {/each}
  </main>
</div>

{#if Changelog}
  <Changelog />
{/if}
