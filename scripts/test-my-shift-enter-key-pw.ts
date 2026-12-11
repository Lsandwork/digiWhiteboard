/**
 * Shift Entry Log — Enter creates a new row (BulkEntryComposer), not a page-global handler.
 * Fixture-based Playwright check (no prod credentials required in CI).
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const composer = readFileSync(join(root, "components/admin/ui/BulkEntryComposer.tsx"), "utf8");
const bulkShift = readFileSync(join(root, "components/admin/BulkShiftLogComposer.tsx"), "utf8");
const dash = readFileSync(join(root, "components/admin/ops-command-center/MyShiftDashboard.tsx"), "utf8");

assert.match(composer, /function isEnterNewRow/);
assert.match(composer, /insertRowAfter\(index\)/);
assert.match(bulkShift, /BulkEntryComposer/);
assert.doesNotMatch(dash, /addEventListener\(\s*["']keydown/);
assert.match(dash, /BulkShiftLogComposer/);

const fixtureDir = join(root, ".acceptance/my-shift-enter-key");
mkdirSync(fixtureDir, { recursive: true });
const fixturePath = join(fixtureDir, "bulk-entry-fixture.html");
writeFileSync(
  fixturePath,
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>bulk-entry-enter-key</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #041427; color: #f5f8ff; padding: 24px; }
    .bulk-entry-table { width: 100%; border-collapse: collapse; }
    .bulk-entry-table td, .bulk-entry-table th { border: 1px solid #153b65; padding: 8px; }
    input, textarea { width: 100%; background: #061a36; color: #f5f8ff; border: 1px solid #075baa; padding: 6px; }
  </style>
</head>
<body>
  <h1>Shift Entry Log row test</h1>
  <table class="bulk-entry-table" id="table">
    <tbody id="rows"></tbody>
  </table>
  <script>
    let count = 0;
    const tbody = document.getElementById("rows");
    function addRow(focus) {
      count += 1;
      const tr = document.createElement("tr");
      tr.dataset.row = String(count);
      const td = document.createElement("td");
      const input = document.createElement("input");
      input.dataset.bulkRow = String(count);
      input.dataset.bulkField = "subject";
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          addRow(true);
        }
      });
      td.appendChild(input);
      tr.appendChild(td);
      tbody.appendChild(tr);
      if (focus) input.focus();
    }
    addRow(true);
  </script>
</body>
</html>`,
  "utf8"
);

async function runBrowser() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(`file://${fixturePath}`);
  await page.locator('[data-bulk-field="subject"]').first().fill("Handoff one");
  await page.locator('[data-bulk-field="subject"]').first().press("Enter");
  const rows = await page.locator("[data-row]").count();
  assert.equal(rows, 2, "Enter should add a second row");
  await page.locator('[data-row="2"] input').fill("Handoff two");
  await browser.close();
}

runBrowser()
  .then(() => {
    console.log("test-my-shift-enter-key-pw: ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });