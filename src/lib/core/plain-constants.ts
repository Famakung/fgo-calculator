// Plain (zero-i18n) constants re-exported from `src/scripts/constants.js` so worker-bundled
// domain modules never pull `i18n.ts` and `EN_MESSAGES` into worker chunks.
export * from "../../scripts/constants.js";
