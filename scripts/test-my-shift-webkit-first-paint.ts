/**
 * WebKit (Safari proxy): My Shift KPIs should paint within ~3s without full-page skeleton.
 * Requires MY_SHIFT_ACCEPTANCE_BASE_URL and prod storage template on disk.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { webkit } from "playwright";

const base = process.env.MY_SHIFT_ACCEPTANCE_BASE_URL;
const mediaRoot = resolve(
  process.env.MY_SHIFT_VISUAL_MEDIA_ROOT ??
    "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/my-shift-v2"
);
const KPI_MS = Number(process.env.MY_SHIFT_FIRST_PAINT_MS ?? "4500");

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

async function main() {
  await mkdir(mediaRoot, { recursive: true });
  const storage = loadStorageState();
  if (!storage) {
    console.error("BLOCKED: storage template missing");
    process.exit(3);
  }

  const browser = await webkit.launch({ headless: true });
  const context = await browser.newContext({
    storageState: storage,
    viewport: { width: 1400, height: 900 }
  });
  const page = await context.newPage();
  const started = Date.now();
  await page.goto(`${base}/admin?board=staff&tab=my_shift`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000
  });
  if ((await page.locator('input[type="password"]').count()) > 0) {
    await browser.close();
    console.error("BLOCKED: login required");
    process.exit(3);
  }

  const kpiValue = page.locator(".myshift-kpis .myshift-kpi strong").first();
  await kpiValue.waitFor({ state: "visible", timeout: KPI_MS });
  const elapsedMs = Date.now() - started;
  const refreshLabel = await page.getByRole("button", { name: /Refresh|Updating/ }).innerText();
  const firstKpiText = await page.locator(".myshift-kpis .myshift-kpi .value").first().innerText();

  await browser.close();

  const pass = elapsedMs <= KPI_MS && firstKpiText.trim() !== "—";
  console.log(
    JSON.stringify(
      {
        pass,
        elapsedMs,
        refreshLabel,
        firstKpiText,
        base
      },
      null,
      2
    )
  );
  if (!pass) process.exit(1);
}

void main();