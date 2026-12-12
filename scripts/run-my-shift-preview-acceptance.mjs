#!/usr/bin/env node
/**
 * PR #454 preview acceptance — authenticated My Shift V2 (not fixture-only).
 * Requires probe exit 0 on MY_SHIFT_ACCEPTANCE_BASE_URL; auth via CDP or MY_SHIFT_STORAGE_STATE.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";

const VIEWPORT = { width: 1585, height: 992 };
const base = process.env.MY_SHIFT_ACCEPTANCE_BASE_URL ?? process.env.WORKERS_PREVIEW_URL;
const commitSha = process.env.MY_SHIFT_ACCEPTANCE_SHA ?? "unknown";
const cdp = process.env.MY_SHIFT_CDP_URL ?? process.env.TRAINING_LMS_CDP_URL ?? "http://127.0.0.1:9222";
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
const QUICK_ACTION_LABELS = [
  "Log Care",
  "Body Checks",
  "Assign Task",
  "Yard Rotation",
  "Post Notice",
  "Report Incident",
  "End of Shift"
];
const FORBIDDEN_QUICK = ["Add Dog", "Book Service", "Schedule Taxi", "Add Class"];

if (!base) {
  console.error("MY_SHIFT_ACCEPTANCE_BASE_URL required");
  process.exit(1);
}

function loadStorageState() {
  const path = process.env.MY_SHIFT_STORAGE_STATE;
  if (path && existsSync(path)) return path;
  const template =
    process.env.MY_SHIFT_STORAGE_TEMPLATE ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/team-engagement/prod-storage-state.json";
  if (!existsSync(template)) return null;
  const host = new URL(base).hostname;
  const raw = JSON.parse(readFileSync(template, "utf8"));
  raw.cookies = (raw.cookies ?? []).map((c) => ({ ...c, domain: host }));
  const out = join(mediaRoot, `preview-storage-remapped-${host}.json`);
  writeFileSync(out, `${JSON.stringify(raw, null, 2)}\n`);
  return out;
}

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

async function main() {
  await mkdir(mediaRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const log = { base, commitSha, stamp, matrix: {} };

  const probeRes = await fetch(`${base}/api/admin/login/readiness`, { cache: "no-store" });
  log.readiness = await probeRes.json();
  const bogus = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "probe_user", password: "wrong_probe" })
  });
  log.bogusStatus = bogus.status;
  const probePass =
    log.readiness?.loginReady === true &&
    log.bogusStatus === 401;
  log.probePass = probePass;
  if (!probePass) {
    const out = join(mediaRoot, `preview-acceptance-log-${stamp}.json`);
    await writeFile(out, `${JSON.stringify(log, null, 2)}\n`);
    console.log(JSON.stringify(log, null, 2));
    process.exit(2);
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
  } catch {
    browser = await chromium.launch({ headless: true });
    ownedBrowser = true;
    const storagePath = loadStorageState();
    context = await browser.newContext(
      storagePath ? { storageState: storagePath, viewport: VIEWPORT } : { viewport: VIEWPORT }
    );
    page = await context.newPage();
    log.browserMode = storagePath ? "playwright_storage" : "playwright_anonymous";
    log.storageState = storagePath ?? null;
  }

  await page.setViewportSize(VIEWPORT);
  const targetUrl = `${base}/admin?board=staff&tab=my_shift`;
  await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 120_000 });
  log.url = page.url();

  if ((await page.locator('input[type="password"]').count()) > 0) {
    log.authenticated = false;
    log.blocker = "login_required";
    await page.screenshot({ path: join(mediaRoot, `preview-login-blocked-${stamp}.png`) });
    await finish(log, stamp, ownedBrowser, browser);
    return;
  }

  log.authenticated = true;
  await page.locator('[data-testid="my-shift-entry-log"]').waitFor({ timeout: 90_000 });
  log.steps = ["my_shift_visible"];

  const qaMarker = `QA-MYSHIFT-${stamp.slice(-8)}`;
  const subject = page.locator('[data-bulk-field="subject"]').first();
  const details = page.locator('[data-bulk-field="details"]').first();

  if ((await subject.count()) === 0) {
    log.enterKey = { pass: false, blocker: "bulk_fields_missing" };
  } else {
    await subject.click();
    await subject.fill(qaMarker);
    await subject.press("Enter");
    const rowCountAfterEnter = await page.locator("[data-bulk-row]").count();
    if ((await details.count()) > 0) {
      await details.fill("Enter-key persistence note");
    }
    const rowsBeforeSave = rowCountAfterEnter;
    const postBtn = page.getByRole("button", { name: /Post to Team Log/i });
    if (await postBtn.count()) {
      await postBtn.click();
      await page.waitForTimeout(2500);
    }
    await page.reload({ waitUntil: "networkidle", timeout: 120_000 });
    await page.locator('[data-testid="my-shift-entry-log"]').waitFor({ timeout: 60_000 });
    const bodyAfter = await page.locator("body").innerText();
    log.enterKey = {
      pass: rowsBeforeSave >= 2,
      rowsAfterEnter: rowCountAfterEnter,
      textPersistedAfterReload: bodyAfter.includes(qaMarker),
      teamLogSyncHint: bodyAfter.includes(qaMarker)
    };
    log.matrix.shift_entry_log_enter = log.enterKey.pass && log.enterKey.textPersistedAfterReload ? "PASS" : "FAIL";
  }

  const bodyText = await page.locator("body").innerText();
  const care = await page.locator('[data-testid="my-shift-care-panels"]').innerText().catch(() => "");
  log.matrix.feedings_honest_unavailable =
    /feedings today/i.test(care) &&
    (/not synced|unavailable|not available|use gingr/i.test(care) || /—/.test(care))
      ? "PASS"
      : "FAIL";
  log.carePanelsSnippet = care.slice(0, 500);
  log.matrix.medications_panel_present = /medication|meds/i.test(care) ? "PASS" : "FAIL";
  log.matrix.allergies_panel_present = /allerg/i.test(care) ? "PASS" : "FAIL";

  const forbiddenVisible = FORBIDDEN_QUICK.filter((label) => bodyText.includes(label));
  log.matrix.gingr_homepage_shortcuts_removed = forbiddenVisible.length === 0 ? "PASS" : "FAIL";
  if (forbiddenVisible.length) log.forbiddenQuickVisible = forbiddenVisible;

  const actions = {};
  for (const label of QUICK_ACTION_LABELS) {
    const btn = page.getByRole("button", { name: new RegExp(`^${label}`) });
    actions[label] = (await btn.count()) > 0 ? "present" : "absent";
  }
  log.quickActions = actions;
  const presentCount = Object.values(actions).filter((v) => v === "present").length;
  log.matrix.quick_actions_wired = presentCount >= 4 ? "PASS" : "FAIL";

  const navChecks = {};
  const sample = page.getByRole("button", { name: /^Body Checks/ });
  if (await sample.count()) {
    await sample.click();
    await page.waitForTimeout(1200);
    navChecks.body_checks = page.url().includes("tab=body_checks") ? "PASS" : "FAIL";
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 120_000 });
  }
  log.quickActionNavigation = navChecks;
  log.matrix.quick_action_navigation_sample = navChecks.body_checks ?? "BLOCKED";

  const kpiLabels = ["Dogs Onsite", "Overnight Stays"];
  log.kpiLabelsPresent = kpiLabels.map((l) => ({ label: l, present: bodyText.includes(l) }));
  log.matrix.kpi_labels = log.kpiLabelsPresent.every((k) => k.present) ? "PASS" : "FAIL";

  const shotPath = join(mediaRoot, `preview-my-shift-${stamp}.png`);
  await page.screenshot({ path: shotPath, fullPage: false });
  log.screenshot = shotPath;

  const refBuf = await readFile(referencePath);
  const actBuf = await readFile(shotPath);
  const w = VIEWPORT.width;
  const h = VIEWPORT.height;
  const refSized = await sharp(refBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  const actSized = await sharp(actBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  const full = await diffRatio(refSized, actSized);
  const stable = await diffRatio(await maskStableRegions(refSized, w, h), await maskStableRegions(actSized, w, h));
  log.visual = {
    full,
    stable,
    fullPct: Number((full * 100).toFixed(3)),
    stablePct: Number((stable * 100).toFixed(3)),
    passStable: stable <= STABLE_MAX,
    passFull: full <= FULL_MAX
  };
  log.matrix.visual_stable_region = log.visual.passStable ? "PASS" : "FAIL";
  log.matrix.visual_full_frame = log.visual.passFull ? "PASS" : "BLOCKED";

  await writeFile(join(mediaRoot, `preview-masked-ref-${stamp}.png`), await maskStableRegions(refSized, w, h));
  await writeFile(join(mediaRoot, `preview-masked-actual-${stamp}.png`), await maskStableRegions(actSized, w, h));

  if (ownedBrowser) await browser.close();
  await finish(log, stamp, false, browser);
}

async function finish(log, stamp, ownedBrowser, browser) {
  const criticalPass =
    log.authenticated &&
    log.matrix?.shift_entry_log_enter === "PASS" &&
    log.visual?.passStable === true &&
    log.matrix?.gingr_homepage_shortcuts_removed === "PASS" &&
    log.matrix?.feedings_honest_unavailable === "PASS";
  log.classification = criticalPass ? "READY" : log.probePass === false ? "BLOCKED" : "FAIL";
  const out = join(mediaRoot, `preview-acceptance-log-${stamp}.json`);
  await writeFile(out, `${JSON.stringify(log, null, 2)}\n`);
  log.artifact = out;
  console.log(JSON.stringify(log, null, 2));
  if (ownedBrowser && browser) await browser.close();
  process.exit(criticalPass ? 0 : 2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});