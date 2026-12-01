/* Servant Info tab lazy entry point — loaded on demand via import() */
import { ServantInfoGrid } from "./servant-info-grid.js";

export function initServantInfo() {
  ServantInfoGrid.init();
}
