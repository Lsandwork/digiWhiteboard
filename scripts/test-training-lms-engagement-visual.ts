/**
 * §26 — Visual comparison of Training LMS management workspace vs approved mockup regions.
 * Masks dynamic metric values and module table body before diff scoring.
 *
 * Live: TRAINING_LMS_VISUAL_LIVE=1 + TRAINING_LMS_STORAGE_STATE=path (Playwright storage from owner session).
 * Fixture: default local static shell (structural CSS only).
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";

const VIEWPORT = { width: 1648, height: 928 };
const MEDIA_ROOT = resolve(
  process.env.TRAINING_LMS_VISUAL_MEDIA_ROOT ?? join(process.cwd(), ".acceptance/training-lms-visual-media")
);
const REFERENCE = resolve(
  process.env.TRAINING_LMS_MOCKUP_PATH ??
    join(process.cwd(), "public/team-engagement/lms/reference/approved-mockup.png")
);
const MAX_MISMATCH_RATIO = Number(process.env.TRAINING_LMS_VISUAL_MAX_MISMATCH ?? "0.22");

async function maskDynamicRegions(image: Buffer) {
  const meta = await sharp(image).metadata();
  const w = meta.width ?? VIEWPORT.width;
  const h = meta.height ?? VIEWPORT.height;
  const overlays: sharp.OverlayOptions[] = [];
  // metrics band (~178-242 on ref at h=928)
  overlays.push({ input: await sharp({ create: { width: w, height: Math.round(h * 0.08), channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer(), top: Math.round(h * 0.19), left: Math.round(w * 0.14) });
  // module table rows (lower third)
  overlays.push({
    input: await sharp({ create: { width: Math.round(w * 0.85), height: Math.round(h * 0.22), channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer(),
    top: Math.round(h * 0.76),
    left: Math.round(w * 0.14)
  });
  // video player interior (dynamic content)
  overlays.push({
    input: await sharp({ create: { width: Math.round(w * 0.28), height: Math.round(h * 0.28), channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer(),
    top: Math.round(h * 0.39),
    left: Math.round(w * 0.58)
  });
  return sharp(image).composite(overlays).png().toBuffer();
}

async function diffRatio(a: Buffer, b: Buffer) {
  const left = await sharp(a).resize(VIEWPORT.width, VIEWPORT.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const right = await sharp(b).resize(VIEWPORT.width, VIEWPORT.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  assert.equal(left.info.width, right.info.width);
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

async function captureLive(storageState: string) {
  const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState, viewport: VIEWPORT });
  const page = await context.newPage();
  await page.goto(`${base}/admin?board=staff&tab=team_engagement`, { waitUntil: "networkidle", timeout: 120_000 });
  const opened = await page.evaluate(() => {
    const links = [...document.querySelectorAll(".ro-te-sidebar__link")];
    const target = links.find((el) => (el.textContent ?? "").trim() === "Training LMS");
    if (!target) return false;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  });
  if (!opened) {
    await page.getByRole("button", { name: /Training LMS/i }).click({ timeout: 60_000, force: true });
  }
  const workspace = page.locator('[data-testid="training-lms-management"]');
  await workspace.waitFor({ state: "attached", timeout: 60_000 });
  const clip = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="training-lms-management"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: r.width, height: r.height };
  });
  const shot =
    clip && clip.width > 2 && clip.height > 2
      ? await page.screenshot({ fullPage: false, clip })
      : await page.screenshot({ fullPage: false });
  await browser.close();
  return shot;
}

async function captureFixture() {
  const css = await readFile(join(process.cwd(), "components/admin/team-engagement/training/engagement-lms-workspace.css"), "utf8");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font-family:Inter,system-ui,sans-serif}
    ${css}
    .eg-metric__value::after{content:"—";visibility:hidden}
  </style></head><body>
  <div class="engagement-workspace" data-testid="training-lms-management">
    <div class="eg-lms-hero"><div class="eg-lms-hero__copy"><h2 class="eg-lms-hero__title">Training LMS</h2></div></div>
    <div class="eg-metrics">${Array.from({ length: 6 }).map((_, i) => `<div class="eg-card"><div class="eg-metric__label">K${i + 1}</div><div class="eg-metric__value">0</div></div>`).join("")}</div>
    <div class="eg-content"><nav class="eg-card"><ul class="eg-lms-subnav"><li><button class="is-active">All modules</button></li></ul></nav>
    <div class="eg-card"><div class="eg-editor"><div>Editor</div><div class="eg-video eg-video--empty">Preview</div></div></div></div>
  </div></body></html>`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: VIEWPORT });
  await page.setContent(html, { waitUntil: "networkidle" });
  const shot = await page.screenshot();
  await browser.close();
  return shot;
}

async function cropRegion(image: Buffer, box: { left: number; top: number; width: number; height: number }) {
  return sharp(image).extract(box).png().toBuffer();
}

async function main() {
  await mkdir(MEDIA_ROOT, { recursive: true });
  const storage = process.env.TRAINING_LMS_STORAGE_STATE;
  const live = process.env.TRAINING_LMS_VISUAL_LIVE === "1" && storage;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  if (!live) {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: VIEWPORT });
    const css = await readFile(join(process.cwd(), "components/admin/team-engagement/training/engagement-lms-workspace.css"), "utf8");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font-family:Inter,system-ui,sans-serif}${css}</style></head><body>
    <div class="engagement-workspace" data-testid="training-lms-management"><div class="eg-lms-hero"><div class="eg-lms-hero__copy"><h2 class="eg-lms-hero__title">Training LMS</h2></div></div>
    <div class="eg-metrics">${Array.from({ length: 6 }).map((_, i) => `<div class="eg-card"><div class="eg-metric__label">M${i}</div><div class="eg-metric__value">0</div></div>`).join("")}</div></div></body></html>`;
    await page.setContent(html, { waitUntil: "networkidle" });
    assert.equal(await page.locator(".eg-metrics .eg-card").count(), 6);
    assert.equal(await page.locator(".eg-lms-hero").count(), 1);
    const metricsShot = await page.locator(".eg-metrics").screenshot();
    await browser.close();
    const ref = await readFile(REFERENCE);
    const refMetrics = await cropRegion(ref, { left: 246, top: 178, width: 1210, height: 64 });
    const ratio = await diffRatio(await maskDynamicRegions(metricsShot), await maskDynamicRegions(refMetrics));
    await writeFile(join(MEDIA_ROOT, `visual-fixture-metrics-${stamp}.png`), metricsShot);
    await writeFile(join(MEDIA_ROOT, `visual-ref-metrics-crop-${stamp}.png`), refMetrics);
    await writeFile(
      join(MEDIA_ROOT, `visual-metrics-${stamp}.json`),
      JSON.stringify({ mode: "fixture", region: "metrics", mismatchRatio: ratio, maxAllowed: MAX_MISMATCH_RATIO }, null, 2)
    );
    console.log(JSON.stringify({ mode: "fixture", mismatchRatio: ratio }));
    assert.ok(ratio <= MAX_MISMATCH_RATIO, `Metrics strip mismatch ${(ratio * 100).toFixed(2)}%`);
    console.log("test-training-lms-engagement-visual: ok (fixture metrics region)");
    return;
  }

  const actual = await captureLive(storage!);
  const ref = await readFile(REFERENCE);
  const maskedActual = await maskDynamicRegions(actual);
  const maskedRef = await maskDynamicRegions(ref);
  const ratio = await diffRatio(maskedActual, maskedRef);
  await writeFile(join(MEDIA_ROOT, `visual-actual-${stamp}.png`), actual);
  await writeFile(join(MEDIA_ROOT, `visual-masked-diff-source-${stamp}.png`), maskedActual);
  await writeFile(
    join(MEDIA_ROOT, `visual-metrics-${stamp}.json`),
    JSON.stringify({ mode: "live", mismatchRatio: ratio, maxAllowed: MAX_MISMATCH_RATIO, viewport: VIEWPORT }, null, 2)
  );
  console.log(JSON.stringify({ mismatchRatio: ratio, maxAllowed: MAX_MISMATCH_RATIO, mode: "live" }));
  assert.ok(ratio <= MAX_MISMATCH_RATIO, `Visual mismatch ${(ratio * 100).toFixed(2)}% exceeds ${MAX_MISMATCH_RATIO * 100}%`);
  console.log("test-training-lms-engagement-visual: ok (live)");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});