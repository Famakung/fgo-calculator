import { ServantSort, computeCEMatchMatrix } from "../domain.js";
import { ServantData } from "../data.js";
import { CEById, TraitCEs, TraitNames } from "../ce-data.js";
import { DOMFactory, createProgressiveLoader } from "../presentation.js";

export const ceFilterRenderMethods = {
  renderResults(ceFiltered) {
    const grid = document.getElementById("cefilterResults");
    const modeSelect = document.getElementById("cefilterMode");
    const modeRow = document.querySelector(".cefilter-mode-row");
    if (!grid) return;

    const selectedCEObjs = this.state.selectedCEs.map((id) => CEById.get(id)).filter((ce) => ce != null);

    if (selectedCEObjs.length >= 2) {
      if (modeRow) modeRow.style.display = "flex";
    } else {
      if (modeRow) modeRow.style.display = "none";
      if (this.state.mode !== "all") {
        this.state.mode = "all";
        if (modeSelect) modeSelect.value = "all";
      }
    }

    const base = ceFiltered || this._lastCEFiltered || [];
    const avail = this._computeAvail(base);
    this._pruneActiveFilters(avail);
    this._renderFilterRows();

    // Apply search and every Filter Settings row
    let filtered = this._applyFilters(base);

    // Apply match count filter
    if (this.state.matchCounts.length > 0) {
      const countSet = new Set(this.state.matchCounts);
      filtered = filtered.filter((s) => countSet.has(s.matchingCEs.length));
    }

    // Apply sorting
    this._lastSorted = this._sortEntries(filtered);
    this._renderPage();
  },

  _renderPage() {
    const grid = document.getElementById("cefilterResults");
    if (!grid) return;
    const filtered = this._lastSorted || [];

    const pageSize = this._getPageSize();
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (this.state.currentPage > totalPages) {
      this.state.currentPage = totalPages;
    }
    const pageStart = (this.state.currentPage - 1) * pageSize;
    const pageSlice = filtered.slice(pageStart, pageStart + pageSize);

    const frag = document.createDocumentFragment();
    const isFirstPage = this.state.currentPage === 1;
    const cols = this._getCols();
    const portraitQueue = [];
    const badgeQueue = [];
    const imageQueues = { portraits: portraitQueue, badges: badgeQueue };
    const eagerCount = cols * 2;

    pageSlice.forEach(
      ({ servant, matchingCEs, allTraitNames, matchedAscensions, baseMatchesAll, primaryAscension }, idx) => {
        const cardAttrs = isFirstPage && idx < cols ? { fetchpriority: "high" } : {};
        const cardQueues = idx < eagerCount ? imageQueues : null;
        frag.appendChild(
          this._buildCard(
            { servant, matchingCEs, allTraitNames, matchedAscensions, baseMatchesAll, primaryAscension },
            cardAttrs,
            cardQueues,
          ),
        );
      },
    );

    grid.replaceChildren(frag);
    grid.dataset.hydrated = "1";
    this._renderPagination(totalPages);
    this._imageLoader ||= createProgressiveLoader(6);
    this._imageLoader.start([...portraitQueue, ...badgeQueue]);
  },

  _buildCard(
    { servant, matchingCEs, allTraitNames, matchedAscensions, baseMatchesAll, primaryAscension },
    eagerAttrs,
    imageQueues = null,
  ) {
    const card = DOMFactory.el("div", "cefilter-servant-card");

    const imgAsc = !baseMatchesAll && matchedAscensions.length > 0 ? primaryAscension || matchedAscensions[0] : null;
    const imgSrc = imgAsc ? ServantData.getImageForAscension(servant.id, imgAsc) : servant.image;

    let portraitEl;
    if (imageQueues) {
      if (!imgAsc && servant.altImage) {
        const { wrap, imgA, imgB } = DOMFactory.createDeferredSwapImg({
          className: "servant-slot-portrait",
          attrs: { alt: servant.name, ...eagerAttrs },
          fallbackId: servant.id,
        });
        portraitEl = wrap;
        imageQueues.portraits.push({ img: imgA, src: imgSrc, altImg: imgB, altSrc: servant.altImage });
      } else {
        portraitEl = DOMFactory.createDeferredImg("servant-slot-portrait", {
          alt: servant.name,
          ...eagerAttrs,
        });
        DOMFactory.addAscensionFallback(portraitEl, servant.id);
        imageQueues.portraits.push({ img: portraitEl, src: imgSrc });
      }
    } else if (!imgAsc && servant.altImage) {
      portraitEl = DOMFactory.createSwapImg({
        src: imgSrc,
        altSrc: servant.altImage,
        className: "servant-slot-portrait",
        attrs: { alt: servant.name, ...eagerAttrs },
        fallbackId: servant.id,
      });
    } else {
      portraitEl = DOMFactory.createLazyImg(imgSrc, "servant-slot-portrait", {
        alt: servant.name,
        ...eagerAttrs,
      });
      DOMFactory.addAscensionFallback(portraitEl, servant.id);
    }
    if (matchingCEs.length > 0) {
      portraitEl.style.cursor = "pointer";
      portraitEl.onclick = () => {
        if (this._callbacks.openOverlap) {
          this._callbacks.openOverlap({
            servant,
            matchingCEs,
            allTraitNames,
            matchedAscensions,
            baseMatchesAll,
            primaryAscension,
          });
        }
      };
    } else {
      portraitEl.onclick = null;
    }
    card.appendChild(portraitEl);

    const displayName = imgAsc ? ServantData.getAscensionName(servant.id, imgAsc) || servant.name : servant.name;
    const nameEl = DOMFactory.el("div", "cefilter-servant-name");
    if (!imgAsc && servant.altName) {
      DOMFactory.fillSwapName(nameEl, displayName, servant.altName);
    } else {
      nameEl.textContent = displayName;
    }
    card.appendChild(nameEl);

    const spiritronLabel = ServantData.getSpiritronLabel(servant.id, matchingCEs, matchedAscensions, baseMatchesAll);
    const labelParts = (matchedAscensions || []).map((key) => ServantData.getAscensionLabel(servant.id, key));
    if (spiritronLabel) labelParts.push(spiritronLabel);
    if (labelParts.length > 0) {
      const ascLabel = DOMFactory.el("div", "cefilter-ascension-label");
      ascLabel.textContent = labelParts.join("\n");
      card.appendChild(ascLabel);
    }

    if (matchingCEs.length > 0) {
      const badges = DOMFactory.el("div", ["ce-badges", "grid-micro"]);
      matchingCEs.forEach((ce) => {
        const badge = imageQueues
          ? DOMFactory.createDeferredImg("cefilter-match-badge", {
              alt: ce.name,
              title: ce.name,
            })
          : DOMFactory.createLazyImg(ce.thumbImage, "cefilter-match-badge", {
              alt: ce.name,
              title: ce.name,
            });
        DOMFactory.addSimpleFallback(badge, "cefilter-match-badge-fallback", ce.id);
        if (imageQueues) imageQueues.badges.push({ img: badge, src: ce.thumbImage });
        badge.style.cursor = "pointer";
        badge.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!this.state.selectedCEs.includes(ce.id)) {
            this.state.selectedCEs.push(ce.id);
            this.state.currentPage = 1;
            this.render();
          }
        });
        badges.appendChild(badge);
      });
      card.appendChild(badges);
    }

    return card;
  },

  _renderPagination(totalPages) {
    ["cefilterPaginationTop", "cefilterPaginationBottom"].forEach((id) => {
      const container = document.getElementById(id);
      if (!container) return;
      container.replaceChildren();

      const currentPage = this.state.currentPage;
      const frag = document.createDocumentFragment();

      const prevBtn = DOMFactory.el("button", "cefilter-page-btn", { type: "button" });
      prevBtn.textContent = "\u2039";
      prevBtn.setAttribute("aria-label", "Previous page");
      if (currentPage <= 1) {
        prevBtn.disabled = true;
      } else {
        prevBtn.addEventListener("click", () => {
          this.state.currentPage = currentPage - 1;
          this._renderPage();
        });
      }
      frag.appendChild(prevBtn);

      const indicator = DOMFactory.el("span", "cefilter-page-indicator");
      indicator.textContent = `${currentPage} / ${totalPages}`;
      frag.appendChild(indicator);

      const nextBtn = DOMFactory.el("button", "cefilter-page-btn", { type: "button" });
      nextBtn.textContent = "\u203a";
      nextBtn.setAttribute("aria-label", "Next page");
      if (currentPage >= totalPages) {
        nextBtn.disabled = true;
      } else {
        nextBtn.addEventListener("click", () => {
          this.state.currentPage = currentPage + 1;
          this._renderPage();
        });
      }
      frag.appendChild(nextBtn);

      container.replaceChildren(frag);
    });
  },

  /* A result card is a servant plus the ascension its traits were matched on, and that list is what both
     the sort keys and every filter row reads. With no ascension named the card shows no single form, so it
     reads every form: a sub-attribute that arrives with an ascension (415's Earth, from her 3rd) is not on
     `servant.traits`, which is the intersection of her stages. */
  _traitsOf(entry) {
    return ServantData.getEntryTraits(entry);
  },

  _sortEntries(entries) {
    return ServantSort.sorted(
      entries,
      this.state.sortBy,
      this.state.sortOrder,
      (entry) => (entry.servant && entry.servant.collectionNo) || entry.servant.id,
      (entry) => this._traitsOf(entry),
    );
  },

  computeAllCEMatches() {
    if (this._allCEMatchesCache) return this._allCEMatchesCache;
    const matrix = computeCEMatchMatrix(ServantData.servants, TraitCEs, TraitNames);
    return this._hydrateMatchResults(matrix);
  },
};
