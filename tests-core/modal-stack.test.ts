import { test } from "vitest";
import assert from "node:assert/strict";
import { modalStack, bindModalScrollLock } from "$stores/modal-stack.svelte";
import { doc } from "./setup-dom";

function mkModal(): HTMLDivElement {
  const el = doc.createElement("div");
  el.className = "servant-modal open";
  return el as unknown as HTMLDivElement;
}

test("open pushes to top; isTop only reports the topmost", () => {
  const a = mkModal();
  const b = mkModal();
  modalStack.open({ id: "a", el: a, openerEl: null, onClose: () => {} });
  assert.equal(modalStack.isTop("a"), true);
  modalStack.open({ id: "b", el: b, openerEl: null, onClose: () => {} });
  assert.equal(modalStack.isTop("b"), true);
  assert.equal(modalStack.isTop("a"), false);
  modalStack.close("a");
  modalStack.close("b");
});

test("Escape closes only the topmost modal", () => {
  const a = mkModal();
  const b = mkModal();
  let closedA = 0;
  let closedB = 0;
  modalStack.open({
    id: "a",
    el: a,
    openerEl: null,
    onClose: () => {
      closedA += 1;
      modalStack.close("a");
    },
  });
  modalStack.open({
    id: "b",
    el: b,
    openerEl: null,
    onClose: () => {
      closedB += 1;
      modalStack.close("b");
    },
  });

  doc.dispatchKeydown("Escape");
  assert.equal(closedB, 1);
  assert.equal(closedA, 0);
  assert.equal(modalStack.isTop("a"), true);

  doc.dispatchKeydown("Escape");
  assert.equal(closedA, 1);
});

test("close restores focus to the opener element", () => {
  const opener = doc.createElement("button");
  const el = mkModal();
  modalStack.open({ id: "x", el, openerEl: opener, onClose: () => {} });
  assert.equal(doc.activeElement, el);
  modalStack.close("x");
  assert.equal(doc.activeElement, opener);
});

test("close can skip focus restoration", () => {
  const opener = doc.createElement("button");
  const el = mkModal();
  modalStack.open({ id: "y", el, openerEl: opener, onClose: () => {} });
  modalStack.close("y", { restoreFocus: false });
  assert.equal(doc.activeElement, el);
});

test("bindModalScrollLock returns a cleanup that removes its listeners", () => {
  const el = mkModal();
  const unbind = bindModalScrollLock(el as unknown as HTMLElement);
  assert.equal(typeof unbind, "function");
  unbind();
});
