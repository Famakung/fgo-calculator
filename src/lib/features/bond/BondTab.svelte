<script lang="ts">
  import { bondState } from "#stores/bond.svelte";
  import { appState, tr } from "#stores/app.svelte";
  import { assetUrl } from "#core/asset-url";
  import { Quest } from "#core/domain";
  import ServantPickerModal from "#ui/ServantPickerModal.svelte";
  import QuestSelector from "./QuestSelector.svelte";
  import PartySlots from "./PartySlots.svelte";
  import BondResults from "./BondResults.svelte";
  import AscensionModal from "./AscensionModal.svelte";
  import CeSelectorModal from "./CeSelectorModal.svelte";
  import "../../../styles/01-bond.css";

  function commitNumber(e: Event, setter: (raw: string, commit: boolean) => void, read: () => number) {
    const input = e.currentTarget as HTMLInputElement;
    setter(input.value, true);
    input.value = String(read());
  }

  /* Servant index, traits and bond tables load once, then the saved party is restored from localStorage. */
  $effect(() => {
    if (appState.activeTab !== "bond") return;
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

  <ServantPickerModal
    open={bondState.servantPickerSlot !== null}
    multi={false}
    lockClasses={bondState.questMain === "gd" ? Quest.classIds(bondState.questClass) : null}
    onSelectSingle={(servant: any) => bondState.handleServantPicked(servant)}
    onClose={() => bondState.closeServantPicker()}
  />
  <AscensionModal />
  <CeSelectorModal />
</div>
