/**
 * Regression: Training LMS acceptance pipeline must enforce runtime cleanup guards.
 *
 * Run: npx tsx scripts/test-training-lms-acceptance-cleanup.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import { join } from "node:path";
import {
  TRAINING_LMS_ACCEPTANCE_STAGES,
  assertDestructiveQaCleanupAllowed,
  canRunDestructiveQaCleanup,
  createInitialAcceptancePipelineState,
  createMemoryAcceptanceStateStore,
  markStaffStageFailed,
  markStaffStageSucceeded,
  resumeAcceptanceFromStaffStage,
  runAcceptancePipeline,
  runDestructiveQaCleanupPhase,
  runEmergencyDestructiveQaCleanup
} from "../lib/training-lms/acceptance-stages";
import { createRecordingDestructiveQaCleanupActions } from "./training-lms-acceptance-cleanup-actions";

// 1. Stage ordering invariant.
assert.deepEqual([...TRAINING_LMS_ACCEPTANCE_STAGES], [
  "super_admin_browser",
  "staff_playwright",
  "qa_cleanup"
]);

// 2. Guard API.
assert.equal(canRunDestructiveQaCleanup({ staffStageComplete: false }), false);
assert.equal(canRunDestructiveQaCleanup({ staffStageComplete: true }), true);
assert.throws(() => assertDestructiveQaCleanupAllowed({ staffStageComplete: false }), /staff acceptance stage completes/);

async function runMatrix(): Promise<void> {
  // Success: cleanup after staff complete.
  {
    const calls: string[] = [];
    const store = createMemoryAcceptanceStateStore(
      markStaffStageSucceeded({
        ...createInitialAcceptancePipelineState("success-run"),
        superAdminBrowserComplete: true
      })
    );
    await runDestructiveQaCleanupPhase(store, createRecordingDestructiveQaCleanupActions(calls));
    assert.deepEqual(calls, ["disableQaStaffUser", "archiveQaModule"]);
    assert.equal(store.snapshot()?.qaCleanupComplete, true);
  }

  // Failure: staff stage fails → cleanup blocked.
  {
    const calls: string[] = [];
    const store = createMemoryAcceptanceStateStore();
    await assert.rejects(
      () =>
        runAcceptancePipeline({
          store,
          handlers: {
            superAdminBrowser: async () => {},
            staffPlaywright: async () => {
              throw new Error("staff login failed");
            }
          },
          throughStage: "staff_playwright",
          runCleanup: true,
          cleanupActions: createRecordingDestructiveQaCleanupActions(calls)
        }),
      /staff login failed/
    );
    assert.equal(store.snapshot()?.staffStageComplete, false);
    assert.equal(calls.length, 0);
    await assert.rejects(
      () => runDestructiveQaCleanupPhase(store, createRecordingDestructiveQaCleanupActions(calls)),
      /destructive QA cleanup blocked/
    );
  }

  // Interrupted: partial run persists SA complete, staff incomplete, cleanup blocked.
  {
    const calls: string[] = [];
    const store = createMemoryAcceptanceStateStore();
    const partial = await runAcceptancePipeline({
      store,
      handlers: {
        superAdminBrowser: async () => {},
        staffPlaywright: async () => {
          throw new Error("interrupted before staff finished");
        }
      },
      throughStage: "super_admin_browser"
    });
    assert.equal(partial.superAdminBrowserComplete, true);
    assert.equal(partial.staffStageComplete, false);
    await assert.rejects(
      () => runDestructiveQaCleanupPhase(store, createRecordingDestructiveQaCleanupActions(calls)),
      /destructive QA cleanup blocked/
    );
    assert.equal(calls.length, 0);
  }

  // Retry: resume with staff incomplete still blocks cleanup; after staff success cleanup runs.
  {
    const calls: string[] = [];
    const store = createMemoryAcceptanceStateStore(
      markStaffStageFailed(
        {
          ...createInitialAcceptancePipelineState("retry-run"),
          superAdminBrowserComplete: true
        },
        "prior interrupt"
      )
    );
    await assert.rejects(
      () => runDestructiveQaCleanupPhase(store, createRecordingDestructiveQaCleanupActions(calls)),
      /destructive QA cleanup blocked/
    );
    let staffAttempts = 0;
    await resumeAcceptanceFromStaffStage({
      store,
      handlers: {
        superAdminBrowser: async () => {},
        staffPlaywright: async () => {
          staffAttempts += 1;
        }
      },
      runCleanup: true,
      cleanupActions: createRecordingDestructiveQaCleanupActions(calls)
    });
    assert.equal(staffAttempts, 1);
    assert.equal(store.snapshot()?.staffStageComplete, true);
    assert.deepEqual(calls, ["disableQaStaffUser", "archiveQaModule"]);
  }

  // Emergency bypass requires explicit authorization.
  {
    const calls: string[] = [];
    const store = createMemoryAcceptanceStateStore(createInitialAcceptancePipelineState("emergency"));
    await assert.rejects(
      () =>
        runEmergencyDestructiveQaCleanup(store, createRecordingDestructiveQaCleanupActions(calls), {
          authorizedEmergency: false
        }),
      /authorized-emergency/
    );
    await runEmergencyDestructiveQaCleanup(store, createRecordingDestructiveQaCleanupActions(calls), {
      authorizedEmergency: true
    });
    assert.deepEqual(calls, ["disableQaStaffUser", "archiveQaModule"]);
    assert.equal(store.snapshot(), null);
  }
}

runMatrix().then(() => {
// Canonical runners must import runtime guards (secondary static check — not primary enforcement).
const canonicalCliFiles = [
  "v73-pw-acceptance-cli.ts",
  "v73-pw-browser-run-cli.ts",
  "v73-pw-staff-resume-cli.ts",
  "training-lms-acceptance-emergency-cleanup-cli.ts"
];
for (const name of canonicalCliFiles) {
  const source = readFileSync(join(process.cwd(), "scripts", name), "utf8");
  assert.match(source, /acceptance-stages/);
  assert.match(source, /runAcceptancePipeline|runDestructiveQaCleanupPhase|runEmergencyDestructiveQaCleanup|resumeAcceptanceFromStaffStage/);
}

const packageJson = readFileSync(join(process.cwd(), "package.json"), "utf8");
assert.match(packageJson, /test-training-lms-acceptance-cleanup\.ts/);

console.log("test-training-lms-acceptance-cleanup: ok (runtime matrix + canonical runner imports)");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});