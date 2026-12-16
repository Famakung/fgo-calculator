import { test } from "vitest";
import assert from "node:assert/strict";
import { findBandInkRow, findVerticalInkBounds, computeTrimmedHeight } from "#core/servant-info/capture-trim";

// Pure pixel-buffer fixtures: rgba Uint8ClampedArray, one flat background plus explicit ink rows/pixels.
function makePixels(width, height, bg) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0];
    data[i + 1] = bg[1];
    data[i + 2] = bg[2];
    data[i + 3] = 255;
  }
  return data;
}

function paintRow(data, width, y, rgb) {
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
  }
}

function paintPixel(data, width, x, y, rgb) {
  const i = (y * width + x) * 4;
  data[i] = rgb[0];
  data[i + 1] = rgb[1];
  data[i + 2] = rgb[2];
}

test("trims trailing blank rows back to exact mirrored top/bottom padding", () => {
  const width = 4;
  const height = 10;
  const data = makePixels(width, height, [255, 255, 255]);
  [2, 3, 4].forEach((y) => paintRow(data, width, y, [0, 0, 0]));
  const bounds = findVerticalInkBounds(data, width, height);
  assert.deepEqual(bounds, { top: 2, bottom: 4 });
  const trimmed = computeTrimmedHeight(height, bounds, height);
  assert.equal(trimmed, 7, "height = bottom + 1 + top");
  assert.equal(trimmed - 1 - bounds.bottom, bounds.top, "bottom padding mirrors top padding");
});

test("dark background (non-white corner) trims identically", () => {
  const width = 5;
  const height = 9;
  const data = makePixels(width, height, [17, 20, 27]);
  [1, 2].forEach((y) => paintRow(data, width, y, [200, 210, 220]));
  const bounds = findVerticalInkBounds(data, width, height);
  assert.deepEqual(bounds, { top: 1, bottom: 2 });
  assert.equal(computeTrimmedHeight(height, bounds, height), 4);
});

test("tolerance boundary treats delta <= 2 as background and delta >= 3 as ink", () => {
  const width = 4;
  const height = 6;
  const data = makePixels(width, height, [255, 255, 255]);
  // Fully-background row with a lone delta-2 pixel is ignored; delta-3 pixel is ink.
  paintPixel(data, width, 0, 1, [253, 255, 255]);
  paintPixel(data, width, 0, 3, [252, 255, 255]);
  const bounds = findVerticalInkBounds(data, width, height);
  assert.deepEqual(bounds, { top: 3, bottom: 3 }, "delta 2 stays bg, delta 3 becomes ink");
});

test("all-background canvas reports no ink and falls back to full height", () => {
  const width = 4;
  const height = 6;
  const data = makePixels(width, height, [17, 20, 27]);
  const bounds = findVerticalInkBounds(data, width, height);
  assert.deepEqual(bounds, { top: -1, bottom: -1 });
  assert.equal(computeTrimmedHeight(height, bounds, height), height);
  assert.equal(computeTrimmedHeight(height, null, height), height, "null bounds fall back");
});

test("ink touching both edges clamps within [1, canvasHeight]", () => {
  const width = 3;
  const height = 6;
  const data = makePixels(width, height, [255, 255, 255]);
  // Keep (0,0) as background (the corner is the sampled bg); ink the rest of the top row and the whole bottom row.
  paintPixel(data, width, 1, 0, [0, 0, 0]);
  paintRow(data, width, height - 1, [0, 0, 0]);
  const bounds = findVerticalInkBounds(data, width, height);
  assert.deepEqual(bounds, { top: 0, bottom: 5 });
  const trimmed = computeTrimmedHeight(height, bounds, height);
  assert.equal(trimmed, height, "clamped to canvas height");
  assert.ok(trimmed >= 1 && trimmed <= height);
});

test("inverted bounds fall back to full height", () => {
  assert.equal(computeTrimmedHeight(10, { top: 4, bottom: 2 }, 10), 10);
});

test("findBandInkRow scans top-down and bottom-up strips identically to findVerticalInkBounds", () => {
  const width = 4;
  const height = 10;
  const data = makePixels(width, height, [17, 20, 27]);
  [2, 5, 7].forEach((y) => paintRow(data, width, y, [220, 220, 220]));
  assert.equal(findBandInkRow(data, width, height, 17, 20, 27, 2, false), 2);
  assert.equal(findBandInkRow(data, width, height, 17, 20, 27, 2, true), 7);
  const blank = makePixels(width, 4, [17, 20, 27]);
  assert.equal(findBandInkRow(blank, width, 4, 17, 20, 27, 2, false), -1);
  assert.equal(findBandInkRow(blank, width, 4, 17, 20, 27, 2, true), -1);
});
