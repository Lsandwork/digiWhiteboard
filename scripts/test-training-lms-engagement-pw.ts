/**
 * §25 Playwright acceptance — Training LMS management (+ optional staff) on fitdog.
 *
 * Requires owner-authorized session:
 *   TRAINING_LMS_STORAGE_STATE=/path/to/storage.json
 *   TRAINING_LMS_ACCEPTANCE_BASE_URL=https://fitdog.ruffops.com (default)
 *
 * Without storage state, runs structure-only skip (CI) unless TRAINING_LMS_PW_REQUIRE_LIVE=1.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
const storage = process.env.TRAINING_LMS_STORAGE_STATE;
const requireLive = process.env.TRAINING_LMS_PW_REQUIRE_LIVE === "1";
const mediaRoot = resolve(
  process.env.TRAINING_LMS_VISUAL_MEDIA_ROOT ?? join(process.cwd(), ".acceptance/training-lms-visual-media")
);

async function main() {
  if (!storage) {
    if (requireLive) throw new Error("TRAINING_LMS_STORAGE_STATE required for live Playwright acceptance.");
    console.log("test-training-lms-engagement-pw: skip (no TRAINING_LMS_STORAGE_STATE)");
    return;
  }

  await mkdir(mediaRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const browser = await chromium.launch({ headless: false, channel: "chrome" }).catch(() => chromium.launch({ headless: true }));
  const context = await browser.newContext({ storageState: storage, viewport: { width: 1648, height: 928 } });
  const page = await context.newPage();
  const log: string[] = [];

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
  log.push("management_workspace_visible");

  const previewCalls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/admin/training-lms") && req.method() === "POST") {
      const body = req.postData() ?? "";
      if (body.includes("management_preview_playback")) previewCalls.push("preview");
      if (body.includes("start_session")) previewCalls.push("start_session");
      if (body.includes('"complete"')) previewCalls.push("complete");
    }
  });

  const playBtn = page.locator(".eg-table__thumb").first();
  if (await playBtn.count()) {
    await playBtn.click();
    await page.waitForTimeout(1500);
    const video = page.locator("video.eg-video");
    await video.waitFor({ timeout: 30_000 });
    assert.equal(await video.evaluate((el) => el.hasAttribute("controls")), true);
    await video.evaluate((el: HTMLVideoElement) => {
      el.muted = true;
      void el.play();
    });
    await page.waitForTimeout(2000);
    await video.evaluate((el: HTMLVideoElement) => {
      el.currentTime = Math.min(5, el.duration || 0);
    });
    log.push("management_video_play_seek");
  } else {
    log.push("management_no_published_video_row");
  }

  assert.ok(!previewCalls.includes("start_session"), "preview must not start staff session");
  assert.ok(!previewCalls.includes("complete"), "preview must not complete training");

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").trim() === "Export completions CSV");
    btn?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  log.push("export_csv_clicked");

  await page.screenshot({ path: join(mediaRoot, `pw-management-${stamp}.png`), fullPage: false });
  await writeFile(join(mediaRoot, `pw-management-log-${stamp}.json`), JSON.stringify({ log, previewCalls, base }, null, 2));

  await browser.close();
  console.log("test-training-lms-engagement-pw: ok", log.join(", "));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});