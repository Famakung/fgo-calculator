/* Bond tab lazy entry point — loaded on demand via import() */
import { BondApp } from "./bond-app.js";

export function initBond() {
  BondApp.init();
}
