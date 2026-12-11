/* Servant Info tab lazy entry point — loaded on demand via import() */
import { ServantInfoGrid } from "./servant-info-grid.js";

export function initServantInfo() {
  ServantInfoGrid.init();
}

/* Changelog rows jump straight to a servant; the module is already loaded by then, so this just
   forwards the id to the grid's resolver. */
export function openServantDetailById(svtId) {
  return ServantInfoGrid.openById(svtId);
}
