/**
 * Regression: multi-stage Training LMS acceptance must not run destructive QA cleanup
 * before the staff Playwright stage completes.
 *
 * Run: npx tsx scripts/test-training-lms-acceptance-cleanup.ts
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TRAINING_LMS_ACCEPTANCE_STAGES,
  assertDestructiveQaCleanupAllowed,
  auditAcceptanceRunnerSource,
  canRunDestructiveQaCleanup
} from "../lib/training-lms/acceptance-stages";

// 1. Ordered stages include staff before cleanup.
assert.deepEqual([...TRAINING_LMS_ACCEPTANCE_STAGES], [
  "super_admin_browser",
  "staff_playwright",
  "qa_cleanup"
]);
const staffIndex = TRAINING_LMS_ACCEPTANCE_STAGES.indexOf("staff_playwright");
const cleanupIndex = TRAINING_LMS_ACCEPTANCE_STAGES.indexOf("qa_cleanup");
assert.ok(staffIndex >= 0 && cleanupIndex > staffIndex);

// 2. Cleanup guard blocks until staff stage completes.
assert.equal(canRunDestructiveQaCleanup({ staffStageComplete: false }), false);
assert.equal(canRunDestructiveQaCleanup({ staffStageComplete: true }), true);
assert.throws(
  () => assertDestructiveQaCleanupAllowed({ staffStageComplete: false }),
  /staff acceptance stage completes/
);
assert.doesNotThrow(() => assertDestructiveQaCleanupAllowed({ staffStageComplete: true }));

// 3. Static audit — browser runner must not teardown in finally.
assert.throws(
  () =>
    auditAcceptanceRunnerSource(
      `async function run() { try { await x(); } finally { await disableQaStaffUser(); } }`,
      { basename: "v73-pw-browser-run.js" }
    ),
  /destructive QA cleanup must not run in a finally block/
);

// 4. Staff-resume runner: destructive finally requires staffStageComplete guard.
assert.throws(
  () =>
    auditAcceptanceRunnerSource(
      `async function run() { try { } finally { await archiveQaModule(); } }`,
      { basename: "v73-pw-staff-resume.mjs" }
    ),
  /without staffStageComplete/
);
assert.doesNotThrow(() =>
  auditAcceptanceRunnerSource(
    `async function run() { try { } finally { if (staffStageComplete) { await archiveQaModule(); } } }`,
    { basename: "v73-pw-staff-resume.mjs" }
  )
);

// 5. Committed v73 Playwright runners on disk (when present) must pass audit.
const scriptsDir = join(process.cwd(), "scripts");
const runnerPattern = /^v73-pw-.*\.(js|mjs)$/;
const committedRunners = existsSync(scriptsDir)
  ? readdirSync(scriptsDir).filter((name) => runnerPattern.test(name))
  : [];

for (const basename of committedRunners) {
  const source = readFileSync(join(scriptsDir, basename), "utf8");
  auditAcceptanceRunnerSource(source, { basename });
}

// 6. acceptance-stages module is wired into the main training-lms test package (documented invariant).
const packageJson = readFileSync(join(process.cwd(), "package.json"), "utf8");
assert.match(packageJson, /test-training-lms-acceptance-cleanup\.ts/);

console.log(
  `test-training-lms-acceptance-cleanup: ok (stages + guard${committedRunners.length ? `; audited ${committedRunners.length} runner(s)` : "; no v73-pw runners on disk"})`
);