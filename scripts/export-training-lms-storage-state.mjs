#!/usr/bin/env node
/**
 * Export Playwright storage from Chrome started with --remote-debugging-port=9222.
 * Usage: node scripts/export-training-lms-storage-state.mjs <outPath>
 */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { chromium } from "playwright";

const outPath = process.argv[2];
if (!outPath) {
  console.error("Usage: node scripts/export-training-lms-storage-state.mjs <outPath>");
  process.exit(1);
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const contexts = browser.contexts();
const context = contexts[0] ?? (await browser.newContext());
const pages = context.pages();
const page =
  pages.find((p) => p.url().includes("fitdog.ruffops.com")) ?? pages.find((p) => p.url().startsWith("http")) ?? (await context.newPage());

await mkdir(dirname(outPath), { recursive: true });
await context.storageState({ path: outPath });

const url = page.url();
const hasLogin = await page
  .locator('input[type="password"], text=/Welcome Back/i')
  .first()
  .isVisible()
  .catch(() => false);
const hasTe = url.includes("team_engagement") || url.includes("tab=team_engagement");
let hasLms = false;
if (hasTe && !hasLogin) {
  const lmsBtn = page.getByRole("button", { name: /Training LMS/i });
  if (await lmsBtn.count()) {
    await lmsBtn.click().catch(() => undefined);
    await page.waitForTimeout(1500);
  }
  hasLms = (await page.locator('[data-testid="training-lms-management"]').count()) > 0;
}

console.log(
  JSON.stringify({
    ok: true,
    outPath,
    url: page.url(),
    hasLogin,
    hasTe,
    hasLmsManagement: hasLms
  })
);

await browser.close();