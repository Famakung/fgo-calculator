// DOM-free vertical trim helpers for PNG export. modern-screenshot freezes the HTML-measured height into the SVG
// foreignObject, but the reflowed clone can wrap fewer lines (differing system/CJK font metrics), leaving a phantom
// blank band at the bottom. Measuring the rendered pixels instead of the text makes the crop font-proof.

// Scan one RGBA strip for the first inked row (top-down or bottom-up) against background RGB.
export function findBandInkRow(data, width, height, bgR, bgG, bgB, tolerance = 2, fromBottom = false) {
  if (!data || width <= 0 || height <= 0) return -1;
  const rowHasInk = (y) => {
    let i = y * width * 4;
    for (let x = 0; x < width; x++, i += 4) {
      if (
        Math.abs(data[i] - bgR) > tolerance ||
        Math.abs(data[i + 1] - bgG) > tolerance ||
        Math.abs(data[i + 2] - bgB) > tolerance
      ) {
        return true;
      }
    }
    return false;
  };
  if (fromBottom) {
    for (let y = height - 1; y >= 0; y--) {
      if (rowHasInk(y)) return y;
    }
    return -1;
  }
  for (let y = 0; y < height; y++) {
    if (rowHasInk(y)) return y;
  }
  return -1;
}

// Background RGB is read from the top-left pixel; a pixel counts as ink when any channel differs by more than
// `tolerance`. Returns the first/last inked row, or { top: -1, bottom: -1 } when the canvas is all background.
export function findVerticalInkBounds(data, width, height, tolerance = 2) {
  if (!data || width <= 0 || height <= 0) return { top: -1, bottom: -1 };
  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];
  const top = findBandInkRow(data, width, height, bgR, bgG, bgB, tolerance, false);
  if (top < 0) return { top: -1, bottom: -1 };
  const bottom = findBandInkRow(data, width, height, bgR, bgG, bgB, tolerance, true);
  return { top, bottom };
}

// Crop height that mirrors the measured top padding as exact bottom padding. Falls back to the full canvas height
// when there is no usable ink (blank canvas or inverted bounds), and never returns less than 1px.
export function computeTrimmedHeight(canvasHeight, bounds, fallbackHeight = canvasHeight) {
  if (!bounds || bounds.top < 0 || bounds.bottom < bounds.top) return fallbackHeight;
  const target = bounds.bottom + 1 + bounds.top;
  return Math.max(1, Math.min(canvasHeight, target));
}
