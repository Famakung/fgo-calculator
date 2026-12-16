<script lang="ts">
  import type { Component } from "svelte";
  import { bondState } from "#stores/bond.svelte";
  import { appState, tr } from "#stores/app.svelte";
  import { assetUrl } from "#core/asset-url";
  import { Quest } from "#core/domain";
  import QuestSelector from "./QuestSelector.svelte";
  import PartySlots from "./PartySlots.svelte";
  import BondResults from "./BondResults.svelte";
  import "../../../styles/01-bond.css";

  /* Modals are only needed once opened; fetch each on first open. The plain in-flight guards keep a
     transient import failure retryable: the catch clears the guard and resets the store's open flag,
     so the next click re-triggers the effect. */
  let ServantPicker: Component<any> | null = $state(null);
  let Ascension: Component | null = $state(null);
  let CeSelector: Component | null = $state(null);
  let servantPickerLoading = false;
  let ascensionLoading = false;
  let ceSelectorLoading = false;

  $effect(() => {
    if (bondState.servantPickerSlot !== null && !ServantPicker && !servantPickerLoading) {
      servantPickerLoading = true;
      void import("#ui/ServantPickerModal.svelte")
        .then((m) => {
          ServantPicker = m.default;
        })
        .catch((e) => {
          console.warn("ServantPickerModal failed to load", e);
          bondState.closeServantPicker();
        })
        .finally(() => {
          servantPickerLoading = false;
        });
    }
  });

  $effect(() => {
    if (bondState.ascensionTarget && !Ascension && !ascensionLoading) {
      ascensionLoading = true;
      void import("./AscensionModal.svelte")
        .then((m) => {
          Ascension = m.default;
        })
        .catch((e) => {
          console.warn("AscensionModal failed to load", e);
          bondState.closeAscension();
        })
        .finally(() => {
          ascensionLoading = false;
        });
    }
  });

  $effect(() => {
    if (bondState.cePickerTarget && !CeSelector && !ceSelectorLoading) {
      ceSelectorLoading = true;
      void import("./CeSelectorModal.svelte")
        .then((m) => {
          CeSelector = m.default;
        })
        .catch((e) => {
          console.warn("CeSelectorModal failed to load", e);
          bondState.closeCePicker();
        })
        .finally(() => {
          ceSelectorLoading = false;
        });
    }
  });

  function commitNumber(e: Event, setter: (raw: string, commit: boolean) => void, read: () => number) {
    const input = e.currentTarget as HTMLInputElement;
    setter(input.value, true);
    input.value = String(read());
  }

  /* Servant index, traits and bond tables load once, then the saved party is restored from localStorage. */
  $effect(() => {
    if (!appState.clientReady || appState.activeTab !== "bond") return;
    void bondState.ensureLoaded();
  });
</script>

<div>
  <QuestSelector />

  <div class="card">
    <div class="card-inner">
      <div class="card-title" data-i18n="bond.partySetup">{tr("bond.partySetup")}</div>
      <PartySlots />

      <div class="bond-card-actions">
        <div class="bond-max-ap">
          <img
            class="bond-max-ap-img"
            src={assetUrl("icons/100_bordered.webp")}
            alt={tr("bond.maxAp")}
            width="142"
            height="155"
            loading="lazy"
            decoding="async"
          />
          <div class="bond-input-box bond-max-ap-box">
            <label class="bond-input-box-label" for="maxApInput" data-i18n="bond.maxAp"> {tr("bond.maxAp")}</label>
            <input
              class="bond-input-box-field bond-max-ap-input"
              id="maxApInput"
              type="number"
              min="1"
              max="999"
              step="1"
              inputmode="numeric"
              value={bondState.maxAp}
              oninput={(e) => bondState.setMaxAp(e.currentTarget.value)}
              onchange={(e) =>
                commitNumber(
                  e,
                  (raw, commit) => bondState.setMaxAp(raw, commit),
                  () => bondState.maxAp,
                )}
            />
          </div>
        </div>

        <div class="bond-teapot">
          <img
            class="bond-teapot-img"
            src={assetUrl("icons/teapot.webp")}
            alt={tr("bond.teapot")}
            width="142"
            height="155"
            loading="lazy"
            decoding="async"
          />
          <div class="bond-input-box bond-teapot-box">
            <label class="bond-input-box-label" for="teapotCountInput" data-i18n="bond.teapot">
              {tr("bond.teapot")}
            </label>
            <input
              class="bond-input-box-field bond-teapot-input"
              id="teapotCountInput"
              type="number"
              min="0"
              max="9999"
              step="1"
              inputmode="numeric"
              value={bondState.teapotCount}
              oninput={(e) => bondState.setTeapotCount(e.currentTarget.value)}
              onchange={(e) =>
                commitNumber(
                  e,
                  (raw, commit) => bondState.setTeapotCount(raw, commit),
                  () => bondState.teapotCount,
                )}
            />
          </div>
          <label class="bond-teapot-switch" for="teapotToggle">
            <input
              type="checkbox"
              id="teapotToggle"
              aria-label={tr("bond.useTeapotAria")}
              checked={bondState.teapotOn}
              onchange={(e) => bondState.setTeapotOn(e.currentTarget.checked)}
            />
            <span class="bond-teapot-slider" aria-hidden="true"></span>
          </label>
        </div>

        <button
          class="calculate-btn"
          id="bondCalculateBtn"
          type="button"
          data-i18n="bond.calculateBtn"
          onclick={() => bondState.calculate()}
        >
          {tr("bond.calculateBtn")}
        </button>
      </div>
    </div>
  </div>

  <BondResults />

  {#if ServantPicker}
    <ServantPicker
      open={bondState.servantPickerSlot !== null}
      multi={false}
      lockClasses={bondState.questMain === "gd" ? Quest.classIds(bondState.questClass) : null}
      onSelectSingle={(servant: any) => bondState.handleServantPicked(servant)}
      onClose={() => bondState.closeServantPicker()}
    />
  {/if}
  {#if Ascension}
    <Ascension />
  {/if}
  {#if CeSelector}
    <CeSelector />
  {/if}
</div>
