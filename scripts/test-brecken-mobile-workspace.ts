import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BRECKEN_MOBILE_MORE, BRECKEN_MOBILE_PRIMARY } from "../lib/brecken/mobile-workspace-nav";
import { validateBreckenEvidence, normalizeBreckenResult, safeFallback } from "../lib/brecken/safety";

const root = process.cwd();
const workspace = readFileSync(join(root, "components/brecken/BreckenWorkspace.tsx"), "utf8");
const css = readFileSync(join(root, "components/brecken/brecken.css"), "utf8");
const capture = readFileSync(join(root, "components/brecken/BreckenCapture.tsx"), "utf8");

assert.equal(BRECKEN_MOBILE_PRIMARY.length, 4);
assert.equal(BRECKEN_MOBILE_MORE.length, 4);
assert.match(workspace, /bk-mobile-nav/);
assert.match(workspace, /bk-mobile-context/);
assert.match(workspace, /visitedTabs/);
assert.match(workspace, /bk-follow-anchor/);
assert.match(capture, /switchCamera/);
assert.match(capture, /facingMode/);
assert.match(capture, /Switch/);
assert.match(css, /\.bk-mobile-nav/);
assert.match(css, /--bk-keyboard-offset/);
assert.match(css, /overflow-x: clip/);
assert.match(css, /\.bk-hero \{ display: none; \}/);

const scrubbedSummaryOnly = validateBreckenEvidence(
  normalizeBreckenResult(
    {
      summary: "2 cm mass with high confidence",
      observations: ["alert"],
      limitations: [],
      actions: ["Give 10 mg/kg daily"],
      urgency: "monitor",
      followUp: "95% sure tomorrow"
    },
    safeFallback()
  ),
  true
);
assert.ok(!scrubbedSummaryOnly.summary.includes("2 cm"));
assert.ok(!scrubbedSummaryOnly.summary.includes("high confidence"));
assert.ok(scrubbedSummaryOnly.summary.includes("unsupported"));
assert.ok(!scrubbedSummaryOnly.actions.some((line) => /mg\/kg|evidence scrubbed/i.test(line)));
assert.ok(!scrubbedSummaryOnly.followUp.includes("%"));

console.log("Brecken mobile workspace layout and evidence scrub regressions passed.");