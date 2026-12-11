#!/usr/bin/env node
/**
 * My Shift V2 live acceptance — CDP-connected browser (preview or prod).
 * - Enter-key regression on Shift Entry Log (real BulkEntryComposer)
 * - Full + stable-region visual scores vs reference mockup
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";

const VIEWPORT = { width: 1585, height: 992 };
const cdp = process.env.MY_SHIFT_CDP_URL ?? process.env.TRAINING_LMS_CDP_URL ?? "http://127.0.0.1:9222";
const base =
  process.env.MY_SHIFT_ACCEPTANCE_BASE_URL ??
  process.env.WORKERS_PREVIEW_URL ??
  process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ??
  "https://fitdog.ruffops.com";
const mediaRoot = resolve(
  process.env.MY_SHIFT_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/my-shift-v2"
);
const storeExactRef =
  "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/assets/reference/my-shift-exact.png";
const referencePath = resolve(
  process.env.MY_SHIFT_MOCKUP_PATH ??
    (existsSync(storeExactRef)
      ? storeExactRef
      : join(process.cwd(), "public/assets/ruffops/my-shift/v2/reference-mockup.png"))
);
const STABLE_MAX = Number(process.env.MY_SHIFT_VISUAL_MAX_MISMATCH ?? "0.02");
const FULL_MAX = Number(process.env.MY_SHIFT_VISUAL_FULL_MAX_MISMATCH ?? "0.35");

async function main() {
const mediaRootResolved = mediaRoot;
await mkdir(mediaRootResolved, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const log = { cdp, base, stamp, steps: [] };

async function diffRatio(a, b) {
  const left = await sharp(a).resize(VIEWPORT.width, VIEWPORT.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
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

async function maskStableRegions(image, width, height) {
  const overlays = [];
  const paint = async (w, h, top, left) => ({
    input: await sharp({
      create: { width: w, height: h, channels: 4, background: { r: 4, g: 20, b: 39, alpha: 255 } }
    })
      .png()
      .toBuffer(),
    top,
    left
  });
  overlays.push(await paint(Math.round(width * 0.84), Math.round(height * 0.09), Math.round(height * 0.14), Math.round(width * 0.15)));
  overlays.push(await paint(Math.round(width * 0.84), Math.round(height * 0.1), Math.round(height * 0.24), Math.round(width * 0.15)));
  overlays.push(await paint(Math.round(width * 0.84), Math.round(height * 0.24), Math.round(height * 0.4), Math.round(width * 0.15)));
  overlays.push(await paint(Math.round(width * 0.25), Math.round(height * 0.12), Math.round(height * 0.03), 0));
  return sharp(image).composite(overlays).png().toBuffer();
}

const host = new URL(base).hostname;
let browser;
let ownedBrowser = false;
let context;
let page;
try {
  browser = await chromium.connectOverCDP(cdp);
  context = browser.contexts()[0] ?? (await browser.newContext());
  page = context.pages().find((p) => p.url().includes(host)) ?? context.pages()[0];
  if (!page) page = await context.newPage();
  log.browserMode = "cdp";
} catch (cdpError) {
  log.cdpConnectFailed = String(cdpError.message ?? cdpError);
  browser = await chromium.launch({ headless: true });
  ownedBrowser = true;
  context = await browser.newContext();
  page = await context.newPage();
  log.browserMode = "playwright_launch";
}

const readinessRes = await fetch(`${base}/api/admin/login/readiness`, { cache: "no-store" });
log.readiness = await readinessRes.json().catch(async () => ({ raw: await readinessRes.text() }));

await page.setViewportSize(VIEWPORT);
const targetUrl = `${base}/admin?board=staff&tab=my_shift`;
if (!page.url().includes("tab=my_shift")) {
  await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 120_000 });
}
log.url = page.url();

const loginForm = page.locator('input[type="password"]');
if (await loginForm.count()) {
  log.authenticated = false;
  log.blocker = "login_required";
  await page.screenshot({ path: join(mediaRootResolved, `live-cdp-login-${stamp}.png`) });
} else {
  log.authenticated = true;
  await page.locator(".ruffops-myshift, [data-testid='my-shift-entry-log']").first().waitFor({ timeout: 90_000 });
  log.steps.push("my_shift_visible");

  const subject = page.locator('[data-bulk-field="subject"]').first();
  if ((await subject.count()) > 0) {
    await subject.click();
    await subject.fill("QA handoff enter-key row");
    await subject.press("Enter");
    const rows = await page.locator("[data-bulk-row]").count();
    log.enterKeyRows = rows;
    log.enterKeyPass = rows >= 2;
    log.steps.push(log.enterKeyPass ? "enter_key_pass" : "enter_key_fail");
  } else {
    log.enterKeyPass = false;
    log.enterKeyBlocker = "bulk_entry_fields_not_found";
  }

  const shotPath = join(mediaRootResolved, `live-cdp-my-shift-${stamp}.png`);
  await page.screenshot({ path: shotPath, fullPage: false });
  log.screenshot = shotPath;

  const refBuf = await readFile(referencePath);
  const actBuf = await readFile(shotPath);
  const w = VIEWPORT.width;
  const h = VIEWPORT.height;
  const refSized = await sharp(refBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  const actSized = await sharp(actBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  log.visual = {
    full: await diffRatio(refSized, actSized),
    stable: await diffRatio(await maskStableRegions(refSized, w, h), await maskStableRegions(actSized, w, h))
  };
  log.visual.passStable = log.visual.stable <= STABLE_MAX;
  log.visual.passFull = log.visual.full <= FULL_MAX;
  await writeFile(join(mediaRootResolved, `live-cdp-masked-ref-${stamp}.png`), await maskStableRegions(refSized, w, h));
  await writeFile(join(mediaRootResolved, `live-cdp-masked-actual-${stamp}.png`), await maskStableRegions(actSized, w, h));
}

const metricsPath = join(mediaRootResolved, `live-cdp-log-${stamp}.json`);
await writeFile(metricsPath, `${JSON.stringify(log, null, 2)}\n`);
console.log(JSON.stringify(log, null, 2));

const pass =
  log.authenticated === true &&
  log.enterKeyPass === true &&
  log.visual?.passStable === true;

if (ownedBrowser) await browser.close();
process.exit(pass ? 0 : 2);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});