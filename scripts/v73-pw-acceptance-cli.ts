/**
 * Full Training LMS v73 acceptance pipeline (Super Admin browser → staff Playwright → optional cleanup).
 *
 * Supported: `node scripts/v73-pw-acceptance.mjs` (not /tmp one-offs).
 */
import process from "node:process";
import {
  createFileAcceptanceStateStore,
  runAcceptancePipeline,
  TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH
} from "../lib/training-lms/acceptance-stages";
import { createDryRunDestructiveQaCleanupActions } from "./training-lms-acceptance-cleanup-actions";
import {
  runV73SuperAdminBrowserStage,
  runV73StaffPlaywrightStage
} from "./training-lms-v73-stage-hooks";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run") || !args.has("--live");
const runCleanup = args.has("--cleanup");
const stateFlag = process.argv.find((a) => a.startsWith("--state="));
const statePath = stateFlag?.slice("--state=".length) ?? TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH;

const store = createFileAcceptanceStateStore(statePath);
const cleanupActions = createDryRunDestructiveQaCleanupActions();

async function main(): Promise<void> {
  if (dryRun) {
    console.log("v73-pw-acceptance: dry-run (pass --live for production API hooks — owner-authorized only)");
  } else {
    console.log("v73-pw-acceptance: live mode — ensure owner authorization before production APIs");
  }

  const finalState = await runAcceptancePipeline({
    store,
    handlers: {
      superAdminBrowser: () => runV73SuperAdminBrowserStage({ dryRun }),
      staffPlaywright: () => runV73StaffPlaywrightStage({ dryRun })
    },
    throughStage: runCleanup ? "qa_cleanup" : "staff_playwright",
    runCleanup,
    cleanupActions
  });

  console.log(JSON.stringify({ ok: true, statePath: store.path, state: finalState }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});