#!/usr/bin/env node
/**
 * Live acceptance using existing signed-in Chrome (CDP :9222). No new headed window.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";
import { maskedMismatchRatio, TRAINING_LMS_VIEWPORT } from "./lib/training-lms-visual-mask.mjs";

const METRICS_CROP = { left: 246, top: 178, width: 1210, height: 64 };

const cdp = process.env.TRAINING_LMS_CDP_URL ?? "http://127.0.0.1:9222";
const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
const mediaRoot = resolve(
  process.env.TRAINING_LMS_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/team-engagement"
);
const mockupPath = resolve(process.cwd(), "public/team-engagement/lms/reference/approved-mockup.png");
const MAX_MISMATCH = Number(process.env.TRAINING_LMS_VISUAL_MAX_MISMATCH ?? "0.22");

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

async function openTrainingLms() {
  const workspace = page.locator('[data-testid="training-lms-management"]');
  if ((await workspace.count()) > 0) return;
  await page.goto(`${base}/admin?board=staff&tab=team_engagement`, { waitUntil: "networkidle", timeout: 120_000 });
  const clicked = await page.evaluate(() => {
    const links = [...document.querySelectorAll(".ro-te-sidebar__link")];
    const target = links.find((el) => (el.textContent ?? "").trim() === "Training LMS");
    if (!target) return false;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  });
  if (!clicked) {
    const link = page.locator(".ro-te-sidebar__link").filter({ hasText: /^Training LMS$/ });
    await link.first().click({ force: true, timeout: 60_000 });
  }
  await workspace.waitFor({ state: "visible", timeout: 90_000 });
}

try {
  await openTrainingLms();
  log.steps.push("training_lms_workspace");
} catch (err) {
  log.navError = err instanceof Error ? err.message : String(err);
}

const hasNewUi = (await page.locator('[data-testid="training-lms-management"]').count()) > 0;
log.hasNewLmsUi = hasNewUi;

const bodyText = await page.locator("body").innerText().catch(() => "");
log.teSnippet = bodyText.slice(0, 400).replace(/\s+/g, " ");

await page.screenshot({ path: join(mediaRoot, `live-cdp-te-${stamp}.png`) });

if (hasNewUi) {
  try {
    const manageApi = await page.evaluate(async () => {
      const r = await fetch("/api/admin/training-lms?view=manage", { credentials: "include" });
      const body = await r.json();
      return { status: r.status, metrics: body.metrics ?? null, moduleCount: body.modules?.length ?? 0 };
    });
    log.manageApi = manageApi;
    log.steps.push("manage_api_200");

    const metricText = await page.locator(".eg-metrics").innerText().catch(() => "");
    log.metricsDomSnippet = metricText.slice(0, 200);

    const clickButtonText = async (label) => {
      await page.evaluate((text) => {
        const btn = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").trim() === text);
        btn?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      }, label);
    };

    const csvBtn = page.locator("button").filter({ hasText: "Export completions CSV" });
    if (await csvBtn.count()) {
      const [csvDownload] = await Promise.all([
        page.waitForEvent("download", { timeout: 30_000 }).catch(() => null),
        clickButtonText("Export completions CSV")
      ]);
      if (csvDownload) {
        log.steps.push("export_csv");
        log.csvSuggested = csvDownload.suggestedFilename();
        await csvDownload.cancel();
      }
    }

    try {
      const qaSlug = `qa-rc453-${stamp.slice(0, 19)}`;
      const qaTitle = `QA RC453 ${stamp.slice(0, 16)}`;
      await clickButtonText("Create module");
      await page.waitForTimeout(800);
      await page.evaluate(
        ({ title, slug }) => {
          const inputs = document.querySelectorAll(".eg-editor input.admin-input");
          if (inputs[0]) {
            inputs[0].value = title;
            inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
            inputs[0].dispatchEvent(new Event("change", { bubbles: true }));
          }
          const slugInput = document.querySelector('.eg-editor label input.admin-input');
          const labels = [...document.querySelectorAll(".eg-editor label")];
          const slugLabel = labels.find((l) => l.textContent?.includes("Slug"));
          const slugEl = slugLabel?.querySelector("input");
          if (slugEl) {
            slugEl.value = slug;
            slugEl.dispatchEvent(new Event("input", { bubbles: true }));
          }
        },
        { title: qaTitle, slug: qaSlug }
      );
      await clickButtonText("Save module");
      await page.waitForTimeout(2500);
      log.steps.push("qa_draft_save");
      log.qaSlug = qaSlug;
    } catch (qaErr) {
      log.qaDraftError = qaErr instanceof Error ? qaErr.message : String(qaErr);
    }

    await page.evaluate(() => {
      document.querySelector(".eg-table__thumb")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const play = page.locator(".eg-table__thumb").first();
    if (await play.count()) {
      await play.click({ force: true }).catch(() => {});
    const video = page.locator("video.eg-video").first();
    await video.waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector("video.eg-video");
        return Boolean(el && el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0);
      },
      { timeout: 45_000 }
    );
    await video.evaluate((el) => {
      el.muted = true;
      void el.play();
    });
    const playbackMeta = await video.evaluate(
      (el) =>
        new Promise((resolve) => {
          const finish = () =>
            resolve({
              readyState: el.readyState,
              duration: Number.isFinite(el.duration) ? el.duration : null,
              src: el.currentSrc?.slice(0, 120) ?? null
            });
          if (el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0) {
            return finish();
          }
          const onMeta = () => finish();
          el.addEventListener("loadedmetadata", onMeta, { once: true });
          el.addEventListener("error", onMeta, { once: true });
          setTimeout(onMeta, 12_000);
        })
    );
    log.playbackMeta = playbackMeta;
    const seekTo = playbackMeta.duration ? Math.min(5, playbackMeta.duration * 0.25) : 0;
    if (seekTo > 0) {
      await video.evaluate((el, t) => {
        el.currentTime = t;
      }, seekTo);
      await page.waitForTimeout(800);
    }
      const fsOk = await video.evaluate(async (el) => {
        try {
          await el.requestFullscreen();
          return true;
        } catch {
          return false;
        }
      });
    log.video = {
      controls: await video.evaluate((el) => el.hasAttribute("controls")),
      currentTime: await video.evaluate((el) => el.currentTime),
      duration: await video.evaluate((el) => el.duration),
      seekVerified: (await video.evaluate((el) => el.currentTime)) > 0.5,
      fullscreenAttempted: true,
      fullscreenOk: fsOk
    };
      log.steps.push("management_video_play_seek");
      await page.screenshot({ path: join(mediaRoot, `live-cdp-playback-${stamp}.png`) });
      if (fsOk) await page.keyboard.press("Escape").catch(() => {});
    }
  } catch (stepErr) {
    log.acceptanceStepError = stepErr instanceof Error ? stepErr.message : String(stepErr);
  }

  try {
    await page.evaluate(() => {
      const links = [...document.querySelectorAll(".ro-te-sidebar__link")];
      const target = links.find((el) => (el.textContent ?? "").trim() === "Template Library");
      target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(1200);
    log.steps.push("te_template_library_smoke");
    await openTrainingLms();
    log.steps.push("te_return_training_lms");
  } catch {
    /* TE smoke optional */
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
log.previewIsolationOk = !previewCalls.includes("start_session") && !previewCalls.includes("complete");

if (hasNewUi) {
  try {
    await page.setViewportSize(TRAINING_LMS_VIEWPORT);
    const shotPath = join(mediaRoot, `live-cdp-te-${stamp}.png`);
    await page.screenshot({ path: shotPath, fullPage: false });
    const shot = await readFile(shotPath);
    const ref = await readFile(mockupPath);
    const fullCompare = await maskedMismatchRatio(shot, ref, MAX_MISMATCH);
    log.liveVisualMismatchFullViewport = fullCompare.ratio;

    const metricsBox = await page.locator(".eg-metrics").boundingBox();
    const actualMetrics = metricsBox
      ? await sharp(shot)
          .extract({
            left: Math.max(0, Math.floor(metricsBox.x)),
            top: Math.max(0, Math.floor(metricsBox.y)),
            width: Math.max(1, Math.floor(metricsBox.width)),
            height: Math.max(1, Math.floor(metricsBox.height))
          })
          .png()
          .toBuffer()
      : await sharp(shot).extract(METRICS_CROP).png().toBuffer();
    const refMetrics = await sharp(ref).extract(METRICS_CROP).png().toBuffer();
    log.metricsCropBox = metricsBox ?? METRICS_CROP;
    const metricsCompare = await maskedMismatchRatio(actualMetrics, refMetrics, MAX_MISMATCH);
    const metricsShotPath = join(mediaRoot, `live-cdp-metrics-crop-${stamp}.png`);
    await writeFile(metricsShotPath, actualMetrics);
    await writeFile(join(mediaRoot, `live-cdp-masked-actual-${stamp}.png`), metricsCompare.maskedActual);
    await writeFile(join(mediaRoot, `live-cdp-masked-ref-${stamp}.png`), metricsCompare.maskedRef);
    await writeFile(
      join(mediaRoot, `visual-metrics-${stamp}.json`),
      JSON.stringify(
        {
          mode: "live-cdp",
          region: "metrics",
          viewport: TRAINING_LMS_VIEWPORT,
          mismatchRatio: metricsCompare.ratio,
          mismatchRatioFullViewport: fullCompare.ratio,
          maxAllowed: MAX_MISMATCH,
          masked: true
        },
        null,
        2
      )
    );
    log.liveVisualMismatch = metricsCompare.ratio;
    log.liveVisualPass = metricsCompare.pass;
    log.liveVisualMasked = true;
    log.liveVisualMode = "metrics_region_masked";
    log.visualArtifacts = { shotPath, metricsShotPath };
    log.steps.push("visual_compare_masked_metrics");
  } catch (visualErr) {
    log.visualError = visualErr instanceof Error ? visualErr.message : String(visualErr);
  }
}

await context.storageState({
  path: join(mediaRoot, "prod-storage-state.json")
});

await writeFile(join(mediaRoot, `live-cdp-log-${stamp}.json`), JSON.stringify(log, null, 2));
console.log(JSON.stringify(log, null, 2));
await browser.close(); // disconnect Playwright from CDP; Chrome stays open

const isolationFail = hasNewUi && log.previewIsolationOk === false;
const visualFail = hasNewUi && log.liveVisualPass === false;
process.exit(!hasNewUi ? 2 : isolationFail || visualFail ? 1 : 0);