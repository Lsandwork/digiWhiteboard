#!/usr/bin/env node
/**
 * Authenticated two-sample med sync check on My Shift preview (ops-command-center API).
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
const GAP_MS = Number(process.env.MY_SHIFT_MED_SYNC_GAP_MS ?? "45_000");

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

async function runTlSync(page) {
  const res = await page.request.post(`${base}/api/admin/my-shift/tl-medication-sync`, {
    failOnStatusCode: false
  });
  const json = res.ok() ? await res.json() : { ok: false, status: res.status() };
  return json;
}

async function fetchMedSync(page) {
  const res = await page.request.get(`${base}/api/admin/ops-command-center`, { failOnStatusCode: false });
  if (!res.ok()) return { ok: false, status: res.status() };
  const json = await res.json();
  const sync = json.carePanels?.medications?.sync ?? {};
  return {
    ok: true,
    generatedAt: json.generatedAt ?? null,
    source: json.carePanels?.medications?.source ?? null,
    total: json.carePanels?.medications?.total ?? null,
    lastSyncAt: sync.lastSyncAt ?? null,
    lastAttemptAt: sync.lastAttemptAt ?? null,
    message: sync.message ?? null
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
  await page.goto(`${base}/admin?board=staff&tab=my_shift`, { waitUntil: "networkidle", timeout: 120_000 });
  if ((await page.locator('input[type="password"]').count()) > 0) {
    await browser.close();
    console.error("BLOCKED: login required");
    process.exit(3);
  }

  const todayPt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const sync1 = await runTlSync(page);
  const cycle1 = await fetchMedSync(page);
  await new Promise((r) => setTimeout(r, GAP_MS));
  const sync2 = await runTlSync(page);
  const cycle2 = await fetchMedSync(page);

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
    sync1,
    sync2,
    cycle1,
    cycle2,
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
  if (!success2) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});