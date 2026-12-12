// Single source of truth: the locale data lives in `src/scripts/i18n/` so the Node build
// scripts, `i18n_tool.py` and the app all read the same file (no duplicate copies to drift).
export * from "../../../scripts/i18n/en.js";
