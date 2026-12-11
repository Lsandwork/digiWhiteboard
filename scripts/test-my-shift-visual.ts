/**
 * My Shift V2 — structural CSS + optional live/screenshot diff against approved mockup regions.
 * Stable regions target ≤2% mismatch after masking dynamic KPI values and care lists.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";

const css = readFileSync(join(process.cwd(), "lib/theme/my-shift.css"), "utf8");
const dash = readFileSync(join(process.cwd(), "components/admin/ops-command-center/MyShiftDashboard.tsx"), "utf8");

assert.match(css, /\.myshift-row--3/);
assert.match(css, /\.myshift-row--care/);
assert.match(css, /\.myshift-glance/);
assert.match(dash, /data-testid="my-shift-care-panels"/);
assert.match(dash, /data-testid="my-shift-entry-log"/);
assert.doesNotMatch(dash, /quick-action-add-dog/);
assert.doesNotMatch(dash, /Add Dog/);

const REFERENCE = resolve(
  process.env.MY_SHIFT_MOCKUP_PATH ?? "public/assets/ruffops/my-shift/v2/reference-mockup.png"
);
const ACTUAL = process.env.MY_SHIFT_VISUAL_ACTUAL;
const MAX_MISMATCH = Number(process.env.MY_SHIFT_VISUAL_MAX_MISMATCH ?? "0.02");

async function maskStableRegions(image: Buffer, width: number, height: number) {
  const overlays: sharp.OverlayOptions[] = [];
  overlays.push({
    input: await sharp({
      create: { width: Math.round(width * 0.82), height: Math.round(height * 0.09), channels: 4, background: { r: 4, g: 20, b: 39, alpha: 255 } }
    })
      .png()
      .toBuffer(),
    top: Math.round(height * 0.14),
    left: Math.round(width * 0.16)
  });
  overlays.push({
    input: await sharp({
      create: { width: Math.round(width * 0.72), height: Math.round(height * 0.28), channels: 4, background: { r: 4, g: 20, b: 39, alpha: 255 } }
    })
      .png()
      .toBuffer(),
    top: Math.round(height * 0.4),
    left: Math.round(width * 0.16)
  });
  return sharp(image).composite(overlays).png().toBuffer();
}

async function diffRatio(a: Buffer, b: Buffer) {
  const left = await sharp(a).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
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

async function main() {
  if (ACTUAL) {
    const refMeta = await sharp(REFERENCE).metadata();
    const width = refMeta.width ?? 1585;
    const height = refMeta.height ?? 992;
    const ref = await maskStableRegions(await sharp(REFERENCE).resize(width, height, { fit: "fill" }).png().toBuffer(), width, height);
    const act = await maskStableRegions(await sharp(ACTUAL).resize(width, height, { fit: "fill" }).png().toBuffer(), width, height);
    const ratio = await diffRatio(ref, act);
    assert.ok(ratio <= MAX_MISMATCH, `visual mismatch ${(ratio * 100).toFixed(2)}% > ${(MAX_MISMATCH * 100).toFixed(2)}%`);
    console.log(`test-my-shift-visual: masked diff ${(ratio * 100).toFixed(2)}%`);
  } else {
    console.log("test-my-shift-visual: structural ok (set MY_SHIFT_VISUAL_ACTUAL for pixel diff)");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});