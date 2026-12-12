<script lang="ts">
  import type { PageData } from "./$types";
  import "../styles/00-core.css";

  const { data }: { data: PageData } = $props();

  let count = $state(0);
  let tab = $state("bond");

  const tabs = ["servantinfo", "cefilter", "bond", "event"] as const;
</script>

<svelte:head>
  <title>FGO Calculator</title>
</svelte:head>

<main class="app-shell" data-smoke-tab={tab}>
  <h1>FGO Calculator — Svelte 5 smoke</h1>
  <p data-testid="build-id">build {data.meta.buildId} · data {data.meta.dataVersion || "none"}</p>

  <section>
    <button type="button" onclick={() => (count += 1)}>count: {count}</button>
  </section>

  <nav>
    {#each tabs as t (t)}
      <button type="button" aria-pressed={tab === t} onclick={() => (tab = t)}>{t}</button>
    {/each}
  </nav>
</main>
