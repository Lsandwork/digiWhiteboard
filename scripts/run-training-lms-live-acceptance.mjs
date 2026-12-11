#!/usr/bin/env node
/**
 * Live §25 + §26 using exported storage state. Does not promote production.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";

const storage = process.env.TRAINING_LMS_STORAGE_STATE;
const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
const mediaRoot = resolve(
  process.env.TRAINING_LMS_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/team-engagement"
);
const mockupPath = resolve(process.cwd(), "public/team-engagement/lms/reference/approved-mockup.png");
const MAX_MISMATCH = Number(process.env.TRAINING_LMS_VISUAL_MAX_MISMATCH ?? "0.28");

if (!storage) {
  console.error("TRAINING_LMS_STORAGE_STATE required");
  process.exit(1);
}

await mkdir(mediaRoot, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const log = { base, stamp, steps: [] };

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ storageState: storage, viewport: { width: 1648, height: 928 } });
const page = await context.newPage();
const previewCalls = [];
page.on("request", (req) => {
  if (!req.url().includes("/api/admin/training-lms")) return;
  const body = req.postData() ?? "";
  if (body.includes("management_preview_playback")) previewCalls.push("preview");
  if (body.includes("start_session")) previewCalls.push("start_session");
  if (body.includes('"complete"')) previewCalls.push("complete");
});

await page.goto(`${base}/admin?board=staff&tab=team_engagement`, { waitUntil: "networkidle", timeout: 120_000 });
log.steps.push({ step: "navigate_te", url: page.url() });

const lms = page.getByRole("button", { name: /Training LMS/i });
await lms.click({ timeout: 60_000 });
await page.waitForTimeout(2000);

const workspace = page.locator('[data-testid="training-lms-management"]');
const hasNewUi = (await workspace.count()) > 0;
log.hasNewLmsUi = hasNewUi;

if (hasNewUi) {
  await page.screenshot({ path: join(mediaRoot, `live-te-lms-${stamp}.png`) });
  const play = page.locator(".eg-table__thumb").first();
  if (await play.count()) {
    await play.click();
    const video = page.locator("video.eg-video");
    await video.waitFor({ timeout: 30_000 });
    await video.evaluate((el) => {
      const v = el;
      v.muted = true;
      void v.play();
    });
    await page.waitForTimeout(2500);
    await video.evaluate((el) => {
      el.currentTime = Math.min(5, el.duration || 0);
    });
    log.steps.push({
      step: "video_play_seek",
      hasControls: await video.evaluate((el) => el.hasAttribute("controls")),
      currentTime: await video.evaluate((el) => el.currentTime)
    });
    await page.screenshot({ path: join(mediaRoot, `live-playback-${stamp}.png`) });
  } else {
    log.steps.push({ step: "no_video_thumb" });
  }
  log.previewCalls = [...previewCalls];
} else {
  await page.screenshot({ path: join(mediaRoot, `live-legacy-te-${stamp}.png`) });
  log.steps.push({ step: "legacy_ui_only_on_host", note: "data-testid training-lms-management missing" });
}

const manageApi = await page.evaluate(async () => {
  const r = await fetch("/api/admin/training-lms?view=manage", { credentials: "include" });
  return { status: r.status, ok: r.ok };
});
log.manageApi = manageApi;

if (hasNewUi && mockupPath) {
  const shot = await readFile(join(mediaRoot, `live-te-lms-${stamp}.png`));
  const ref = await readFile(mockupPath);
  const left = await sharp(shot).resize(1648, 928, { fit: "fill" }).raw().ensureAlpha().toBuffer();
  const right = await sharp(ref).resize(1648, 928, { fit: "fill" }).raw().ensureAlpha().toBuffer();
  let diff = 0;
  const pixels = 1648 * 928;
  for (let i = 0; i < left.length; i += 4) {
    const dr = Math.abs(left[i] - right[i]);
    const dg = Math.abs(left[i + 1] - right[i + 1]);
    const db = Math.abs(left[i + 2] - right[i + 2]);
    if (dr + dg + db > 60) diff += 1;
  }
  log.liveVisualMismatch = diff / pixels;
  log.liveVisualPass = log.liveVisualMismatch <= MAX_MISMATCH;
}

await writeFile(join(mediaRoot, `live-acceptance-log-${stamp}.json`), JSON.stringify(log, null, 2));
console.log(JSON.stringify(log, null, 2));
await browser.close();

if (!hasNewUi) {
  console.error("BLOCKED: new LMS UI not on this host");
  process.exit(2);
}
if (previewCalls.includes("start_session") || previewCalls.includes("complete")) {
  process.exit(1);
}
process.exit(0);