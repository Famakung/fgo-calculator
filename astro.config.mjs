import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import { IMAGE_VERSION } from "./src/scripts/constants.js";
import { injectCspMeta } from "./scripts/csp_meta.js";

// JSON.stringify alone is unsafe in an inline <script>: a serialized value holding
// "</script>" would close the tag early. Escaping <, >, & and the JS line separators
// as \uXXXX leaves the parsed value identical for every value holding none of them.
function jsonForInlineScript(value) {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.codePointAt(0).toString(16).padStart(4, "0")}`,
  );
}

function modulepreloadIntegration() {
  let resolvedBase = "/fgo-calculator/";
  return {
    name: "fgo-modulepreload",
    hooks: {
      "astro:config:done"({ config }) {
        const b = config.base || "/";
        resolvedBase = b.endsWith("/") ? b : `${b}/`;
      },
      "astro:build:done"({ dir }) {
        const distDir = fileURLToPath(dir);
        const astroDir = path.join(distDir, "_astro");
        const indexPath = path.join(distDir, "index.html");
        if (!fs.existsSync(astroDir) || !fs.existsSync(indexPath)) return;
        const files = fs.readdirSync(astroDir).filter((f) => f.endsWith(".js"));
        const findChunk = (prefix) => files.find((f) => f.startsWith(`${prefix}.`) || f.startsWith(`${prefix}-`));
        const base = `${resolvedBase}_astro/`;
        const boot = [
          "main-entry",
          "i18n-chunk",
          "constants-chunk",
          "data-chunk",
          "tab-navigator-chunk",
          "shared-ui-chunk",
          "rolldown-runtime",
        ]
          .map(findChunk)
          .filter(Boolean);
        const links = boot.map((f) => `<link rel="modulepreload" href="${base}${f}" />`).join("");
        const byTab = {
          servantinfo: [findChunk("servant-info-lazy")].filter(Boolean).map((f) => `${base}${f}`),
          cefilter: [
            findChunk("ce-filter-chunk"),
            findChunk("ce-data-chunk"),
            findChunk("domain-chunk"),
            findChunk("combo-card-chunk"),
          ]
            .filter(Boolean)
            .map((f) => `${base}${f}`),
          bond: [findChunk("bond-lazy"), findChunk("ce-data-chunk"), findChunk("domain-chunk")]
            .filter(Boolean)
            .map((f) => `${base}${f}`),
          event: [findChunk("event-lazy"), findChunk("domain-chunk")].filter(Boolean).map((f) => `${base}${f}`),
        };
        const tabScript = `<script>(function(){var t=document.documentElement.getAttribute("data-tab")||"servantinfo",m=${jsonForInlineScript(byTab)};(m[t]||[]).forEach(function(h){var l=document.createElement("link");l.rel="modulepreload";l.href=h;document.head.appendChild(l);});})();</script>`;
        const html = fs.readFileSync(indexPath, "utf8");
        if (html.includes("</head>")) {
          // CSP last: the tab script above is an inline <script> that must be hashed too.
          const withTabs = html.replace("</head>", `${links}${tabScript}</head>`);
          fs.writeFileSync(indexPath, injectCspMeta(withTabs));
        }
        const swPath = path.join(distDir, "sw.js");
        const manifestPath = path.join(distDir, "data", "manifest.json");
        if (fs.existsSync(swPath)) {
          let swVersion = String(Date.now());
          if (fs.existsSync(manifestPath)) {
            try {
              const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
              if (m?.version) swVersion = `${m.version}-${swVersion.slice(-6)}`;
            } catch {
              /* ignore */
            }
          }
          const sw = fs
            .readFileSync(swPath, "utf8")
            .replace("__FGO_SW_VERSION__", swVersion)
            .replace("__FGO_MEDIA_VERSION__", `v${IMAGE_VERSION}`);
          fs.writeFileSync(swPath, sw);
        }
      },
    },
  };
}

export default defineConfig({
  output: "static",
  base: "/fgo-calculator/",
  integrations: [modulepreloadIntegration()],
  // Bare `astro dev` / `astro preview` default to 4321; every script and doc here uses 3000.
  server: { port: 3000 },
  preview: { port: 3000 },
  vite: {
    worker: {
      format: "es",
    },
    build: {
      rolldownOptions: {
        output: {
          // Astro 7 = Vite 8 = Rolldown. The `manualChunks` function form is
          // deprecated and silently drops rules: on 7.4.5 it kept only 2 of the
          // 6 chunk names. `codeSplitting.groups` is Rolldown's replacement, and
          // `priority` preserves the old function's first-match-wins order.
          codeSplitting: {
            groups: [
              { name: "i18n-chunk", test: /\/i18n(?:\.js|\/en(?:-overrides)?\.js)$/, priority: 8 },
              { name: "constants-chunk", test: /\/(?:constants|asset-url)\.js$/, priority: 7 },
              { name: "ce-data-chunk", test: /\/(?:ce-data|data\/(?:craft_essences|traits))\.js$/, priority: 6 },
              { name: "data-chunk", test: /\/data\.js$/, priority: 6 },
              { name: "tab-navigator-chunk", test: /\/(?:tab-navigator|tab-styles)\.js$/, priority: 6 },
              { name: "shared-ui-chunk", test: /\/(?:servant-filters|filter-sections|presentation)\.js$/, priority: 5 },
              {
                name: "domain-chunk",
                test: /\/(?:domain\.js|domain\/(?:schema|bond|combo|quest|event-shop-helpers)\.js|ce-matcher\.js|workers\/worker-client\.js)$/,
                priority: 4,
              },
              { name: "combo-card-chunk", test: /\/(?:combo-card-renderer|workers\/combo-client)\.js$/, priority: 3 },
              // modal-a11y is the shared modal focus/scroll primitive, not a picker: main.js and the
              // Servant Info grid import it, and neither may pull in the heavy picker selectors
              // (check_build_output.js forbids that). Higher priority than selectors-chunk, whose
              // regex would otherwise swallow it.
              { name: "modal-a11y-chunk", test: /\/selectors\/modal-a11y\.js$/, priority: 3 },
              { name: "selectors-chunk", test: /\/selectors(?:\/.*)?\.js$/, priority: 2 },
              { name: "changelog-modal-chunk", test: /\/changelog-modal\.js$/, priority: 2 },
              { name: "event-shop-modal-chunk", test: /\/(?:event-shop-modal|event-planner-parts)\.js$/, priority: 2 },
              {
                name: "servant-info-detail-chunk",
                test: /\/servant-info\/(?:detail-modal-.*|effect-diff|formatters)\.js$/,
                priority: 2,
              },
              { name: "ce-filter-chunk", test: /\/ce-filter(?:-app|\/.*)\.js$/, priority: 1 },
              { name: "main-entry", test: /\/main\.js$/, priority: 0 },
            ],
          },
        },
      },
    },
  },
});
