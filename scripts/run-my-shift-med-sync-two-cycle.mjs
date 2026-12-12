#!/usr/bin/env node
/**
 * Two My Shift ops snapshot loads (fast GET). TL Gingr pull is client POST
 * `/api/admin/my-shift/tl-medication-sync`, not inside the ops snapshot builder.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const base = process.env.MY_SHIFT_ACCEPTANCE_BASE_URL;
const mediaRoot = resolve(
  process.env.MY_SHIFT_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/my-shift-v2"
);
const GAP_MS = Number(process.env.MY_SHIFT_MED_SYNC_GAP_MS ?? "30_000");

if (!base) {
  console.error("MY_SHIFT_ACCEPTANCE_BASE_URL required");
  process.exit(1);
}

function loadStorageState() {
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

function pacificDateKey(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

async function postTlMedSync(page) {
  const started = Date.now();
  const res = await page.request.post(`${base}/api/admin/my-shift/tl-medication-sync`, {
    failOnStatusCode: false,
    timeout: 120_000
  });
  const elapsedMs = Date.now() - started;
  if (!res.ok()) return { ok: false, status: res.status(), elapsedMs };
  const body = await res.json();
  return {
    ok: Boolean(body.ok),
    elapsedMs,
    lastSuccessfulSyncAt: body.lastSuccessfulSyncAt ?? null,
    lastAttemptAt: body.lastAttemptAt ?? null,
    remaining: body.remaining ?? null
  };
}

async function fetchMedSync(page, label) {
  const started = Date.now();
  const res = await page.request.get(`${base}/api/admin/ops-command-center?refresh=1`, {
    failOnStatusCode: false,
    timeout: 15_000
  });
  const elapsedMs = Date.now() - started;
  if (!res.ok()) return { label, ok: false, status: res.status(), elapsedMs };
  const json = await res.json();
  const sync = json.carePanels?.medications?.sync ?? {};
  return {
    label,
    ok: true,
    elapsedMs,
    generatedAt: json.generatedAt ?? null,
    source: json.carePanels?.medications?.source ?? null,
    total: json.carePanels?.medications?.total ?? null,
    lastSyncAt: sync.lastSyncAt ?? null,
    lastAttemptAt: sync.lastAttemptAt ?? null,
    message: sync.message ?? null
  };
}

async function fetchTlBoardMeta(page) {
  const res = await page.request.get(`${base}/api/boards/tl-alerts-reminders`, {
    failOnStatusCode: false,
    timeout: 60_000
  });
  if (!res.ok()) return { ok: false, status: res.status() };
  const json = await res.json();
  return {
    ok: true,
    lastSuccessfulSyncAt: json.meta?.lastSuccessfulSyncAt ?? null,
    remaining: json.summary?.remaining ?? null,
    medicationCount: json.medications?.length ?? 0
  };
}

async function main() {
  await mkdir(mediaRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const storage = loadStorageState();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext(
    storage ? { storageState: storage, viewport: { width: 1400, height: 900 } } : { viewport: { width: 1400, height: 900 } }
  );
  const page = await context.newPage();
  await page.goto(`${base}/admin?board=staff&tab=my_shift`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if ((await page.locator('input[type="password"]').count()) > 0) {
    await browser.close();
    console.error("BLOCKED: login required");
    process.exit(3);
  }

  const todayPt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const post1 = await postTlMedSync(page);
  const cycle1 = await fetchMedSync(page, "cycle_1_ops_snapshot");
  const tl1 = await fetchTlBoardMeta(page);
  await new Promise((r) => setTimeout(r, GAP_MS));
  const post2 = await postTlMedSync(page);
  const cycle2 = await fetchMedSync(page, "cycle_2_ops_snapshot");
  const tl2 = await fetchTlBoardMeta(page);

  const success1 = pacificDateKey(cycle1.lastSyncAt) === todayPt;
  const success2 = pacificDateKey(cycle2.lastSyncAt) === todayPt;
  const attemptAdvances =
    cycle1.lastAttemptAt &&
    cycle2.lastAttemptAt &&
    new Date(cycle2.lastAttemptAt).getTime() >= new Date(cycle1.lastAttemptAt).getTime();

  const log = {
    base,
    todayPt,
    gapMs: GAP_MS,
    path: "POST /api/admin/my-shift/tl-medication-sync + GET /api/admin/ops-command-center?refresh=1",
    post1,
    post2,
    cycle1,
    cycle2,
    tlBoardAfterCycle1: tl1,
    tlBoardAfterCycle2: tl2,
    lastSuccessfulSyncToday: success1 && success2,
    lastAttemptAdvanced: Boolean(attemptAdvances),
    nov24Still:
      cycle2.lastSyncAt?.startsWith("2025-11-2") ||
      cycle2.lastSyncAt?.startsWith("2026-11-24") ||
      cycle2.lastSyncAt?.startsWith("2026-11-25")
  };
  const out = join(mediaRoot, `med-sync-two-cycle-${stamp}.json`);
  await writeFile(out, `${JSON.stringify(log, null, 2)}\n`);
  console.log(JSON.stringify({ ...log, logPath: out }, null, 2));
  await browser.close();
  if (!success2 || log.nov24Still) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});