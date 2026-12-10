/**
 * Resume staff Playwright stage and run guarded QA cleanup when staff acceptance succeeded.
 *
 * Supported: `node scripts/v73-pw-staff-resume.mjs [--cleanup]`
 */
import process from "node:process";
import {
  createFileAcceptanceStateStore,
  resumeAcceptanceFromStaffStage,
  runDestructiveQaCleanupPhase,
  TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH
} from "../lib/training-lms/acceptance-stages";
import { createDryRunDestructiveQaCleanupActions } from "./training-lms-acceptance-cleanup-actions";
import { runV73StaffPlaywrightStage } from "./training-lms-v73-stage-hooks";

const args = new Set(process.argv.slice(2));
const dryRun = !args.has("--live");
const cleanupOnly = args.has("--cleanup-only");
const runCleanup = args.has("--cleanup") || cleanupOnly;
const stateFlag = process.argv.find((a) => a.startsWith("--state="));
const statePath = stateFlag?.slice("--state=".length) ?? TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH;
const store = createFileAcceptanceStateStore(statePath);
const cleanupActions = createDryRunDestructiveQaCleanupActions();

async function main(): Promise<void> {
  if (cleanupOnly) {
    const state = await runDestructiveQaCleanupPhase(store, cleanupActions);
    console.log(JSON.stringify({ ok: true, cleanupOnly: true, state }, null, 2));
    return;
  }

  const state = await resumeAcceptanceFromStaffStage({
    store,
    handlers: {
      superAdminBrowser: async () => {
        /* completed in prior browser-run session */
      },
      staffPlaywright: () => runV73StaffPlaywrightStage({ dryRun })
    },
    runCleanup,
    cleanupActions
  });
  console.log(JSON.stringify({ ok: true, statePath: store.path, state }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});