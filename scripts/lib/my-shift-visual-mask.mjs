import sharp from "sharp";

export const MY_SHIFT_VIEWPORT = { width: 1585, height: 992 };

const MASK_BG = { r: 4, g: 20, b: 39, alpha: 255 };

/**
 * §20 stable-region masks (dynamic/live content + ~1.7% edge bleed into gutters).
 * Documented: internal/my-shift-v2/visual-stable-mask-regions.md
 */
export const MY_SHIFT_STABLE_MASK_SPECS = [
  { name: "header_meta", w: 1, h: 0.107, top: 0, left: 0 },
  { name: "kpi_values", w: 1, h: 0.132, top: 0.0935, left: 0 },
  { name: "row_shift_glance_team", w: 1, h: 0.152, top: 0.2395, left: 0 },
  { name: "care_lists", w: 1, h: 0.142, top: 0.3965, left: 0 },
  { name: "alerts_quick_activity", w: 1, h: 0.142, top: 0.5395, left: 0 },
  { name: "shift_entry_bulk", w: 1, h: 0.302, top: 0.6965, left: 0 }
];

async function paint(w, h) {
  return sharp({ create: { width: w, height: h, channels: 4, background: MASK_BG } })
    .png()
    .toBuffer();
}

export async function maskMyShiftStableRegions(image, width, height) {
  const overlays = [];
  for (const spec of MY_SHIFT_STABLE_MASK_SPECS) {
    overlays.push({
      input: await paint(Math.round(width * spec.w), Math.round(height * spec.h)),
      top: Math.round(height * spec.top),
      left: Math.round(width * spec.left)
    });
  }
  return sharp(image).composite(overlays).png().toBuffer();
}

export async function diffMismatchRatio(a, b, viewport = MY_SHIFT_VIEWPORT) {
  const left = await sharp(a).resize(viewport.width, viewport.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const right = await sharp(b).resize(left.info.width, left.info.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  let diff = 0;
  const pixels = left.info.width * left.info.height;
  for (let i = 0; i < left.data.length; i += 4) {
    const dr = Math.abs(left.data[i] - right.data[i]);
    const dg = Math.abs(left.data[i + 1] - right.data[i + 1]);
    const db = Math.abs(left.data[i + 2] - right.data[i + 2]);
    if (dr + dg + db > 60) diff += 1;
  }
  return diff / pixels;
}