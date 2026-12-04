import { DEBOUNCE_MS } from "./constants.js";

export const DOMFactory = {
  el(tag, className, attrs = {}) {
    const element = document.createElement(tag);
    if (className) {
      if (Array.isArray(className)) {
        className.forEach((c) => element.classList.add(c));
      } else {
        element.className = className;
      }
    }
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === "dataset") {
        Object.entries(value).forEach(([k, v]) => {
          element.dataset[k] = v;
        });
      } else {
        element.setAttribute(key, value);
      }
    });
    return element;
  },

  createLazyImg(src, className, attrs = {}) {
    const { loading = "lazy", decoding = "async", ...rest } = attrs;
    const img = this.el("img", className, { loading, decoding, ...rest, src });
    img.loading = loading;
    img.decoding = decoding;
    return img;
  },

  createDeferredImg(className, attrs = {}) {
    const { src: _ignored, fetchpriority, ...rest } = attrs;
    const img = this.el("img", className, {
      ...rest,
      loading: "eager",
      ...(fetchpriority ? { fetchpriority } : {}),
    });
    img.loading = "eager";
    img.decoding = "async";
    if (fetchpriority) img.fetchPriority = fetchpriority;
    return img;
  },

  appendCheckMark(parent) {
    const check = this.el("div", "ce-filter-check");
    check.textContent = "\u2713";
    parent.appendChild(check);
  },

  capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  },

  addSimpleFallback(img, cssClass, text) {
    img.onerror = () => {
      const fb = this.el("div", cssClass);
      fb.textContent = text;
      img.replaceWith(fb);
    };
  },

  addAscensionFallback(img, fallbackText) {
    img.onerror = () => {
      const fb = this.el("div", "servant-slot-portrait-fallback");
      fb.textContent = fallbackText;
      img.replaceWith(fb);
    };
  },

  createSwapImg(srcOrConfig, altSrc, options = {}) {
    const cfg = typeof srcOrConfig === "object" ? srcOrConfig : { src: srcOrConfig, altSrc, ...options };
    const { src, altSrc: secondSrc, className, attrs = {}, fallbackId } = cfg;
    const wrap = this.el("div", "servant-swap-wrap");
    const classListA = [].concat(className || [], "servant-swap-a");
    const classListB = [].concat(className || [], "servant-swap-b");
    const imgA = this.createLazyImg(src, classListA, attrs);
    const imgB = this.createLazyImg(secondSrc, classListB, { ...attrs, "aria-hidden": "true" });
    if (fallbackId) this.addAscensionFallback(imgA, fallbackId);
    wrap.appendChild(imgA);
    wrap.appendChild(imgB);
    return wrap;
  },

  createDeferredSwapImg({ className, attrs = {}, fallbackId } = {}) {
    const wrap = this.el("div", "servant-swap-wrap");
    const classListA = [].concat(className || [], "servant-swap-a");
    const classListB = [].concat(className || [], "servant-swap-b");
    const imgA = this.createDeferredImg(classListA, attrs);
    const imgB = this.createDeferredImg(classListB, { ...attrs, "aria-hidden": "true" });
    if (fallbackId) this.addAscensionFallback(imgA, fallbackId);
    wrap.appendChild(imgA);
    wrap.appendChild(imgB);
    return { wrap, imgA, imgB };
  },

  fillSwapName(container, primaryName, altName) {
    if (!altName) {
      container.classList.remove("servant-swap-name");
      container.textContent = primaryName;
      return;
    }
    container.classList.add("servant-swap-name");
    const spanA = this.el("span", "servant-swap-a");
    spanA.textContent = primaryName;
    const spanB = this.el("span", "servant-swap-b", { "aria-hidden": "true" });
    spanB.textContent = altName;
    container.replaceChildren(spanA, spanB);
  },
};

function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

export const CollapsibleFactory = {
  build(title, content) {
    const wrapper = DOMFactory.el("div", "filter collapsed");
    const header = DOMFactory.el("div", "filter-header");
    const label = DOMFactory.el("span", "");
    label.textContent = title;
    const arrow = DOMFactory.el("span", "filter-arrow");
    arrow.textContent = "\u25BC";
    header.appendChild(label);
    header.appendChild(arrow);
    header.addEventListener("click", () => {
      wrapper.classList.toggle("collapsed");
      // On first open, promote data-src → src for deferred images
      if (!wrapper.classList.contains("collapsed")) {
        content.querySelectorAll("img[data-src]").forEach((img) => {
          img.src = img.dataset.src;
          img.removeAttribute("data-src");
        });
      }
    });
    wrapper.appendChild(header);
    wrapper.appendChild(content);
    return wrapper;
  },

  createSearchInput(query, onSearch) {
    const searchInput = DOMFactory.el("input", "search-filter", { name: "bond-ce-search" });
    searchInput.type = "text";
    searchInput.placeholder = "Search by ID or name...";
    searchInput.value = query;
    const debouncedSearch = debounce(onSearch, DEBOUNCE_MS);
    searchInput.addEventListener("input", (e) => {
      debouncedSearch(e.target.value);
    });
    return searchInput;
  },

  populateFilterArea(container, query, onSearch, buildExtra) {
    container.replaceChildren();
    const content = DOMFactory.el("div", "filter-content");
    content.appendChild(CollapsibleFactory.createSearchInput(query, onSearch));
    const group = DOMFactory.el("div", "filter-group");
    if (buildExtra) buildExtra(group);
    content.appendChild(group);
    container.appendChild(CollapsibleFactory.build("Filters", content));
  },
};

export function createProgressiveLoader(concurrency = 6) {
  let gen = 0;
  return {
    start(queue) {
      const loadGen = ++gen;
      const total = queue.length;
      if (total === 0) return;
      let nextIdx = 0;

      const pump = () => {
        if (loadGen !== gen || nextIdx >= total) return;
        const task = queue[nextIdx++];
        let settled = false;
        const onSettled = () => {
          if (settled) return;
          settled = true;
          if (loadGen !== gen) return;
          pump();
        };

        task.img.addEventListener("load", onSettled, { once: true });
        task.img.addEventListener("error", onSettled, { once: true });
        task.img.src = task.src;
        if (task.altImg && task.altSrc) {
          task.altImg.src = task.altSrc;
        }
        if (task.img.complete && task.img.naturalWidth > 0) {
          onSettled();
        }
      };

      const workerCount = Math.min(concurrency, total);
      for (let i = 0; i < workerCount; i++) {
        pump();
      }
    },
  };
}

export function formatServantNo(collectionNo, id) {
  return collectionNo > 0 ? `No.${String(collectionNo).padStart(3, "0")}` : `ID.${id}`;
}

export { debounce };
