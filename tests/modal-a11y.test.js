import { test } from "node:test";
import assert from "node:assert/strict";

import { MODAL_SCROLL_AREAS, bindModalScrollLock } from "../src/scripts/selectors/modal-a11y.js";

/* Minimal modal: only the classList and listener surface bindModalScrollLock touches. */
class MockModal {
  constructor() {
    this._classes = new Set();
    this.classList = {
      contains: (c) => this._classes.has(c),
      add: (...cs) => cs.forEach((c) => this._classes.add(c)),
      remove: (...cs) => cs.forEach((c) => this._classes.delete(c)),
    };
    this._listeners = new Map();
    this.prevented = 0;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  fire(type, target) {
    for (const fn of this._listeners.get(type) || []) fn({ target, preventDefault: () => this.prevented++ });
  }
}

const OUTSIDE = { closest: () => null };
const INSIDE = { closest: () => ({}) };

test("MODAL_SCROLL_AREAS includes .changelog-body", () => {
  assert.ok(MODAL_SCROLL_AREAS.includes(".changelog-body"));
});

test("bindModalScrollLock swallows wheel/touchmove on the backdrop but not inside a scroll area", () => {
  const modal = new MockModal();
  modal.classList.add("open");
  bindModalScrollLock(modal);

  modal.fire("wheel", OUTSIDE);
  modal.fire("touchmove", OUTSIDE);
  assert.equal(modal.prevented, 2, "gestures outside a scroll area are prevented");

  modal.fire("wheel", INSIDE);
  modal.fire("touchmove", INSIDE);
  assert.equal(modal.prevented, 2, "gestures inside a scroll area pass through");
});

test("bindModalScrollLock does nothing while the modal is closed", () => {
  const modal = new MockModal();
  bindModalScrollLock(modal);
  modal.fire("wheel", OUTSIDE);
  assert.equal(modal.prevented, 0);
});

test("bindModalScrollLock is idempotent for the same modal", () => {
  const modal = new MockModal();
  modal.classList.add("open");
  bindModalScrollLock(modal);
  bindModalScrollLock(modal);
  modal.fire("wheel", OUTSIDE);
  assert.equal(modal.prevented, 1, "a duplicate bind must not double-handle a gesture");
});
