/* Servant Info tab lazy entry point — loaded on demand via import() */
import { ServantInfoGrid } from "./servant-info-grid.js";

export function initServantInfo() {
  ServantInfoGrid.init();
}

/* Changelog rows jump straight to a servant; the module is already loaded by then, so this just
   forwards the id (and the clicked row, for focus restoration) to the grid's resolver. `options`
   carries the dress jump's `costumeId` so the carousel opens on that costume. */
export function openServantDetailById(svtId, openerEl, options) {
  return ServantInfoGrid.openById(svtId, openerEl, options);
}
