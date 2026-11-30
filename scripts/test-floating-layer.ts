import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calculateFloatingPosition } from "../lib/ui/floating-position";

const root = process.cwd();

const desktop = calculateFloatingPosition({
  anchor: { top: 96, right: 1380, bottom: 140, left: 1336 },
  viewport: { width: 1440, height: 900 },
  preferredWidth: 384,
  preferredHeight: 544
});
assert.equal(desktop.placement, "bottom");
assert.equal(desktop.left, 996, "right-aligned tray stays inside desktop viewport");
assert.equal(desktop.top, 148);
assert.ok(desktop.maxHeight <= 544 && desktop.maxHeight > 0);

const bottomEdge = calculateFloatingPosition({
  anchor: { top: 720, right: 370, bottom: 764, left: 326 },
  viewport: { width: 390, height: 844 },
  preferredWidth: 384,
  preferredHeight: 544
});
assert.equal(bottomEdge.placement, "top", "a bottom-edge trigger opens above instead of clipping below");
assert.ok(bottomEdge.top >= 12);
assert.ok(bottomEdge.top + bottomEdge.maxHeight <= 752, "top placement preserves trigger gap and viewport margin");

const narrow = calculateFloatingPosition({
  anchor: { top: 56, right: 370, bottom: 100, left: 326 },
  viewport: { width: 390, height: 844 },
  preferredWidth: 384,
  preferredHeight: 544
});
assert.equal(narrow.width, 366, "narrow viewports retain twelve-pixel side margins");
assert.equal(narrow.left, 12);

const rowActions = readFileSync(join(root, "components/admin/ui/OpsRowActions.tsx"), "utf8");
assert.match(rowActions, /AdminOverlayPortal/);
assert.match(rowActions, /useFloatingLayer/);
assert.match(rowActions, /event\.key !== "Escape"/);

console.log("Floating overlay geometry passed.");
