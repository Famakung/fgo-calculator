import { test } from "node:test";
import assert from "node:assert/strict";

/* Minimal DOM: the two CE pickers only need getElementById + classList + replaceChildren. */
const elements = new Map();
function mockElement(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      id,
      children: [],
      classList: {
        _set: new Set(),
        add(...c) {
          c.forEach((x) => this._set.add(x));
        },
        remove(...c) {
          c.forEach((x) => this._set.delete(x));
        },
        contains(c) {
          return this._set.has(c);
        },
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      addEventListener() {},
    });
  }
  return elements.get(id);
}

globalThis.document = {
  getElementById: (id) => mockElement(id),
  addEventListener: () => {},
};

test("CEFilterPicker.close releases the rendered grid and the CE->entry index", async () => {
  const { CEFilterPicker } = await import("../src/scripts/selectors/ce-filter-picker.js");
  const grid = mockElement("ceFilterPickerGrid");
  grid.replaceChildren({ nodeType: 1 });
  CEFilterPicker._ceMatchEntries = { 1: {} };
  CEFilterPicker.tempSelected = new Set(["1"]);

  CEFilterPicker.close();

  assert.equal(grid.children.length, 0, "the grid is emptied while hidden");
  assert.equal(CEFilterPicker._ceMatchEntries, null, "the CE->entry index is dropped");
  assert.equal(CEFilterPicker.tempSelected.size, 0, "the draft selection is dropped");
});

test("CEServantOverlap.close releases the rendered groups and the grid", async () => {
  const { CEServantOverlap } = await import("../src/scripts/selectors/ce-servant-overlap.js");
  const grid = mockElement("ceOverlapGrid");
  grid.replaceChildren({ nodeType: 1 });
  CEServantOverlap._modal = mockElement("ceOverlapModal");
  CEServantOverlap._groups = [{ members: [] }];

  CEServantOverlap.close();

  assert.equal(grid.children.length, 0, "the grid is emptied while hidden");
  assert.equal(CEServantOverlap._groups.length, 0, "the combo groups are dropped");
});
