#!/usr/bin/env node
/**
 * PR #454 preview acceptance — authenticated My Shift V2 (not fixture-only).
 * Requires probe exit 0 on MY_SHIFT_ACCEPTANCE_BASE_URL; auth via CDP or MY_SHIFT_STORAGE_STATE.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";
import {
  MY_SHIFT_VIEWPORT,
  diffMismatchRatio,
  maskMyShiftStableRegions
} from "./lib/my-shift-visual-mask.mjs";
import {
  KPI_DEFS,
  QUICK_ACTION_WORKFLOWS,
  decodeSessionRole,
  scrapeKpisFromDom,
  reconcileKpis,
  reconcileMedications,
  verifyQuickActionGridHead
} from "./lib/my-shift-acceptance-helpers.mjs";

const VIEWPORT = MY_SHIFT_VIEWPORT;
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
const REQUIRE_HEAD_LAYOUT = process.env.MY_SHIFT_REQUIRE_HEAD_DEPLOY !== "0";
const EXPECTED_SHA_PREFIX = (process.env.MY_SHIFT_ACCEPTANCE_SHA ?? "a6a2664f").slice(0, 8);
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

  const gridHead = await verifyQuickActionGridHead(page);
  log.deployFingerprint = gridHead;
  log.matrix.preview_deploy_head =
    REQUIRE_HEAD_LAYOUT && !gridHead.pass ? "FAIL" : gridHead.pass ? "PASS" : "BLOCKED";

  const cookies = await context.cookies(base);
  const sessionCookie = cookies.find((c) => c.name === "fitdog_admin_session");
  log.sessionRole = sessionCookie ? decodeSessionRole(sessionCookie.value) : null;

  const snapRes = await page.request.get(`${base}/api/admin/ops-command-center`, { failOnStatusCode: false });
  log.snapshotStatus = snapRes.status();
  const snapshot = snapRes.ok() ? await snapRes.json() : null;
  if (snapshot) {
    log.snapshotGeneratedAt = snapshot.generatedAt ?? null;
    log.facilityPulse = snapshot.facilityPulse ?? null;
    log.liveFloorSummary = snapshot.liveFloor
      ? {
          onSite: snapshot.liveFloor.onSite?.length ?? 0,
          byCategory: snapshot.liveFloor.onSiteByCategory ?? null,
          error: snapshot.liveFloor.error ? String(snapshot.liveFloor.error).slice(0, 160) : null
        }
      : null;
    log.carePanelsApi = {
      medications: {
        total: snapshot.carePanels?.medications?.total ?? null,
        rows: snapshot.carePanels?.medications?.rows?.length ?? 0,
        source: snapshot.carePanels?.medications?.source ?? null,
        syncAt: snapshot.carePanels?.medications?.sync?.lastSyncAt ?? null,
        lastAttemptAt: snapshot.carePanels?.medications?.sync?.lastAttemptAt ?? null
      },
      allergies: {
        total: snapshot.carePanels?.allergies?.total ?? null,
        rows: snapshot.carePanels?.allergies?.rows?.length ?? 0,
        source: snapshot.carePanels?.allergies?.source ?? null,
        syncAt: snapshot.carePanels?.allergies?.sync?.lastSyncAt ?? null
      },
      feedings: {
        rows: snapshot.carePanels?.feedings?.rows?.length ?? 0,
        source: snapshot.carePanels?.feedings?.source ?? null,
        syncAt: snapshot.carePanels?.feedings?.sync?.lastSyncAt ?? null,
        gingrCapability: snapshot.carePanels?.feedings?.gingrCapability ?? null,
        handoff: snapshot.carePanels?.feedings?.handoff?.href ?? null
      }
    };
    const onSiteFeedingNotes =
      snapshot.liveFloor?.onSite?.filter((dog) => dog.feedingInstructions)?.length ?? 0;
    log.feedingInstructionsOnSite = onSiteFeedingNotes;
    log.matrix.gingr_floor_live =
      snapshot.liveFloor?.error ? "FAIL" : snapshot.liveFloor?.onSite ? "PASS" : "FAIL";
    log.matrix.allergies_real_rows =
      snapshot.carePanels?.allergies?.source === "ok" && (snapshot.carePanels?.allergies?.rows?.length ?? 0) > 0
        ? "PASS"
        : snapshot.liveFloor?.error
          ? "BLOCKED"
          : "FAIL";
    log.matrix.feedings_real_rows =
      (snapshot.carePanels?.feedings?.rows?.length ?? 0) > 0
        ? "PASS"
        : onSiteFeedingNotes > 0
          ? "FAIL"
          : snapshot.liveFloor?.error
            ? "BLOCKED"
            : (snapshot.liveFloor?.onSite?.length ?? 0) > 0
              ? "BLOCKED_GINGR_CAPABILITY"
              : "PARTIAL";
  }

  const uiKpis = await scrapeKpisFromDom(page);
  log.uiKpis = uiKpis;
  const kpiReconcile = snapshot
    ? reconcileKpis(uiKpis, snapshot.facilityPulse, snapshot.liveFloor)
    : { pass: false, rows: [], liveFloorNote: null };
  log.kpiReconcile = kpiReconcile;
  log.matrix.kpi_numeric_reconcile = kpiReconcile.pass ? "PASS" : snapshot ? "FAIL" : "BLOCKED";
  log.matrix.kpi_labels = KPI_DEFS.every((d) => uiKpis[d.key] !== undefined) ? "PASS" : "FAIL";

  const bodyText = await page.locator("body").innerText();
  const care = await page.locator('[data-testid="my-shift-care-panels"]').innerText().catch(() => "");
  const feedingRows = snapshot?.carePanels?.feedings?.rows?.length ?? 0;
  log.matrix.feedings_authoritative =
    /feedings today/i.test(care) &&
    (feedingRows > 0 ||
      /no feeding instructions|free-text feeding|from gingr reservation|partner api|machine-readable|unavailable|gingr_api_key|not configured/i.test(
        care
      ))
      ? "PASS"
      : /not synced into ruffops yet/i.test(care)
        ? "FAIL"
        : "PARTIAL";
  log.carePanelsSnippet = care.slice(0, 500);
  log.matrix.medications_panel_present = /medication|meds/i.test(care) ? "PASS" : "FAIL";
  const medReconcile = snapshot
    ? reconcileMedications(snapshot.carePanels?.medications?.rows ?? [], care)
    : { pass: false, note: "no_snapshot" };
  log.medicationsReconcile = medReconcile;
  log.matrix.medications_overdue_honest =
    medReconcile.pass || !snapshot?.carePanels?.medications?.rows?.length ? "PASS" : "FAIL";
  log.matrix.allergies_panel_present = /allerg/i.test(care) ? "PASS" : "FAIL";
  log.matrix.allergies_no_invented_rows =
    !snapshot || (snapshot.carePanels?.allergies?.rows?.length ?? 0) === 0
      ? /unavailable|not configured|gingr_api_key|no documented allergies|sync succeeds/i.test(care) &&
        !/no on-site allergy notes in gingr right now/i.test(care)
        ? "PASS"
        : "FAIL"
      : snapshot.carePanels.allergies.rows.every((row) => care.includes(row.dogName))
        ? "PASS"
        : "FAIL";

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
  log.matrix.quick_actions_wired = presentCount === 7 ? "PASS" : presentCount >= 4 ? "PARTIAL" : "FAIL";

  const workflowResults = {};
  let workflowsPass = true;
  for (const flow of QUICK_ACTION_WORKFLOWS) {
    if (actions[flow.label] !== "present") {
      workflowResults[flow.label] = "absent";
      workflowsPass = false;
      continue;
    }
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 120_000 });
    const btn = page.getByRole("button", { name: new RegExp(`^${flow.label}`) });
    await btn.first().click();
    await page.waitForTimeout(1500);
    const url = page.url();
    const tabOk = url.includes(`tab=${flow.tab}`);
    const body = await page.locator("body").innerText();
    const endOk = tabOk && flow.bodyPattern.test(body);
    workflowResults[flow.label] = endOk ? "PASS" : tabOk ? "FAIL_END_STATE" : "FAIL_TAB";
    if (!endOk) workflowsPass = false;
  }
  await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 120_000 });
  log.quickActionWorkflows = workflowResults;
  log.matrix.quick_actions_workflows = workflowsPass ? "PASS" : "FAIL";

  const qaMarker = `QA-MYSHIFT-${stamp.slice(-8)}`;
  await page.locator('[data-testid="my-shift-entry-log"]').waitFor({ timeout: 60_000 });
  const subject = page.locator('[data-bulk-field="subject"]').first();
  const details = page.locator('[data-bulk-field="details"]').first();
  if ((await subject.count()) === 0) {
    log.enterKey = { pass: false, blocker: "bulk_fields_missing" };
    log.matrix.shift_entry_log_enter = "FAIL";
  } else {
    await subject.click();
    await subject.fill(qaMarker);
    await subject.press("Enter");
    const rowCountAfterEnter = await page.locator("[data-bulk-row]").count();
    if ((await details.count()) > 0) {
      await details.fill("Enter-key persistence note");
    }
    const postBtn = page.getByRole("button", { name: /Post to Team Log/i });
    if (await postBtn.count()) {
      await postBtn.click();
      await page
        .locator(".myshift-note-list")
        .getByText(qaMarker, { exact: false })
        .first()
        .waitFor({ timeout: 60_000 })
        .catch(() => null);
      await page.waitForTimeout(1500);
    }
    await page.reload({ waitUntil: "networkidle", timeout: 120_000 });
    await page.locator('[data-testid="my-shift-entry-log"]').waitFor({ timeout: 60_000 });
    const shiftNotesText = await page.locator(".myshift-note-list").innerText().catch(() => "");
    const persisted = shiftNotesText.includes(qaMarker);
    log.enterKey = {
      pass: rowCountAfterEnter >= 2,
      rowsAfterEnter: rowCountAfterEnter,
      textPersistedAfterReload: persisted,
      teamLogSyncHint: persisted
    };
    log.matrix.shift_entry_log_enter =
      log.enterKey.pass && log.enterKey.textPersistedAfterReload ? "PASS" : "FAIL";
  }

  const ROLE_MATRIX_BLOCKED = [
    "overnight (no preview storage session)",
    "groomer (no preview storage session)",
    "daycare (no preview storage session)",
    "team_leader (no preview storage session)",
    "front_desk_coordinator (no preview storage session)"
  ];
  log.roleMatrix = {
    tested: log.sessionRole ? [{ role: log.sessionRole, my_shift: "PASS", quickActions: presentCount }] : [],
    blocked: ROLE_MATRIX_BLOCKED
  };
  log.matrix.role_matrix_multi_session =
    log.sessionRole === "owner_admin" && presentCount === 7 ? "PARTIAL" : "BLOCKED";

  const shotPath = join(mediaRoot, `preview-my-shift-${stamp}.png`);
  const myShift = page.locator("section.ruffops-myshift");
  await myShift.screenshot({ path: shotPath });
  log.screenshot = shotPath;
  log.screenshotScope = "section.ruffops-myshift";

  const refBuf = await readFile(referencePath);
  const actBuf = await readFile(shotPath);
  const w = VIEWPORT.width;
  const h = VIEWPORT.height;
  const refSized = await sharp(refBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  const actSized = await sharp(actBuf).resize(w, h, { fit: "fill" }).png().toBuffer();
  const full = await diffMismatchRatio(refSized, actSized, VIEWPORT);
  const stable = await diffMismatchRatio(
    await maskMyShiftStableRegions(refSized, w, h),
    await maskMyShiftStableRegions(actSized, w, h),
    VIEWPORT
  );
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

  await writeFile(join(mediaRoot, `preview-masked-ref-${stamp}.png`), await maskMyShiftStableRegions(refSized, w, h));
  await writeFile(join(mediaRoot, `preview-masked-actual-${stamp}.png`), await maskMyShiftStableRegions(actSized, w, h));
  await writeFile(join(mediaRoot, "preview-my-shift-latest.png"), actBuf);
  const sideBySide = spawnSync(
    "node",
    ["scripts/generate-my-shift-side-by-side.mjs", referencePath, shotPath, join(mediaRoot, "my-shift-mockup-vs-preview-side-by-side.png")],
    { cwd: process.cwd(), encoding: "utf8" }
  );
  log.sideBySideArtifact = join(mediaRoot, "my-shift-mockup-vs-preview-side-by-side.png");
  log.sideBySideOk = sideBySide.status === 0;

  const permTest = spawnSync("npm", ["run", "test:my-shift-v2"], { cwd: process.cwd(), encoding: "utf8", timeout: 120_000 });
  log.matrix.permissions_fixture_suite = permTest.status === 0 ? "PASS" : "FAIL";
  if (permTest.status !== 0) log.permissionsFixtureTail = (permTest.stdout + permTest.stderr).slice(-1200);

  if (ownedBrowser) await browser.close();
  await finish(log, stamp, false, browser);
}

async function finish(log, stamp, ownedBrowser, browser) {
  const functionalPass =
    log.matrix?.gingr_floor_live === "PASS" &&
    log.matrix?.allergies_real_rows === "PASS" &&
    log.matrix?.feedings_real_rows === "PASS" &&
    log.matrix?.feedings_authoritative === "PASS";
  const criticalPass =
    log.authenticated &&
    functionalPass &&
    log.enterKey?.pass === true &&
    log.enterKey?.textPersistedAfterReload === true &&
    log.visual?.passStable === true &&
    log.matrix?.gingr_homepage_shortcuts_removed === "PASS" &&
    log.matrix?.kpi_numeric_reconcile === "PASS" &&
    log.matrix?.quick_actions_workflows === "PASS" &&
    log.matrix?.medications_overdue_honest === "PASS" &&
    log.matrix?.permissions_fixture_suite === "PASS" &&
    log.matrix?.preview_deploy_head !== "FAIL";
  const roleBlocked =
    log.roleMatrix?.blocked?.length > 0 && log.matrix?.role_matrix_multi_session !== "PASS";
  const feedingsBlocked = log.matrix?.feedings_real_rows === "BLOCKED_GINGR_CAPABILITY";
  log.classification = criticalPass
    ? roleBlocked
      ? "BLOCKED_OWNER_ACTION_REQUIRED"
      : "READY_FOR_PRODUCTION_ACTIVATION"
    : feedingsBlocked
      ? "BLOCKED_OWNER_ACTION_REQUIRED"
      : log.probePass === false
        ? "BLOCKED"
        : log.matrix?.preview_deploy_head === "FAIL"
          ? "BLOCKED_PREVIEW_NOT_HEAD"
          : "FAIL";
  log.expectedShaPrefix = EXPECTED_SHA_PREFIX;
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