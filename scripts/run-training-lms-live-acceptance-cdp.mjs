#!/usr/bin/env node
/**
 * Live acceptance using existing signed-in Chrome (CDP :9222). No new headed window.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";

const cdp = process.env.TRAINING_LMS_CDP_URL ?? "http://127.0.0.1:9222";
const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
const mediaRoot = resolve(
  process.env.TRAINING_LMS_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/team-engagement"
);
const mockupPath = resolve(process.cwd(), "public/team-engagement/lms/reference/approved-mockup.png");
const MAX_MISMATCH = Number(process.env.TRAINING_LMS_VISUAL_MAX_MISMATCH ?? "0.28");

await mkdir(mediaRoot, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const log = { cdp, base, stamp, steps: [] };

const host = new URL(base).hostname;
const browser = await chromium.connectOverCDP(cdp);
const context = browser.contexts()[0];
let page = context.pages().find((p) => p.url().includes(host)) ?? context.pages()[0];
if (!page.url().includes(host) || !page.url().includes("team_engagement")) {
  await page.goto(`${base}/admin?board=staff&tab=team_engagement`, { waitUntil: "networkidle", timeout: 120_000 });
}

const previewCalls = [];
page.on("request", (req) => {
  if (!req.url().includes("/api/admin/training-lms")) return;
  const body = req.postData() ?? "";
  if (body.includes("management_preview_playback")) previewCalls.push("preview");
  if (body.includes("start_session")) previewCalls.push("start_session");
  if (body.includes('"complete"')) previewCalls.push("complete");
});

await page.setViewportSize({ width: 1648, height: 928 });
log.url = page.url();

const trainingNav = page.locator('button:has-text("Training LMS"), [data-section="training_lms_admin"]');
if (await trainingNav.count()) {
  await trainingNav.first().click();
  await page.waitForTimeout(2000);
}

const hasNewUi = (await page.locator('[data-testid="training-lms-management"]').count()) > 0;
log.hasNewLmsUi = hasNewUi;

const bodyText = await page.locator("body").innerText().catch(() => "");
log.teSnippet = bodyText.slice(0, 400).replace(/\s+/g, " ");

await page.screenshot({ path: join(mediaRoot, `live-cdp-te-${stamp}.png`) });

if (hasNewUi) {
  const play = page.locator(".eg-table__thumb").first();
  if (await play.count()) {
    await play.click();
    const video = page.locator("video.eg-video");
    await video.waitFor({ timeout: 30_000 });
    await video.evaluate((el) => {
      el.muted = true;
      void el.play();
    });
    await page.waitForTimeout(2500);
    await video.evaluate((el) => {
      el.currentTime = Math.min(5, el.duration || 0);
    });
    log.video = {
      controls: await video.evaluate((el) => el.hasAttribute("controls")),
      currentTime: await video.evaluate((el) => el.currentTime),
      duration: await video.evaluate((el) => el.duration)
    };
    await page.screenshot({ path: join(mediaRoot, `live-cdp-playback-${stamp}.png`) });
  }
} else {
  const manageApi = await page.evaluate(async () => {
    const r = await fetch("/api/admin/training-lms?view=manage", { credentials: "include" });
    const text = await r.text();
    return { status: r.status, snippet: text.slice(0, 120) };
  });
  log.manageApi = manageApi;
}

log.previewCalls = [...previewCalls];

if (hasNewUi) {
  const shot = await readFile(join(mediaRoot, `live-cdp-te-${stamp}.png`));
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

await context.storageState({
  path: join(mediaRoot, "prod-storage-state.json")
});

await writeFile(join(mediaRoot, `live-cdp-log-${stamp}.json`), JSON.stringify(log, null, 2));
console.log(JSON.stringify(log, null, 2));
await browser.close(); // disconnect Playwright from CDP; Chrome stays open

process.exit(hasNewUi ? (log.liveVisualPass === false ? 1 : 0) : 2);