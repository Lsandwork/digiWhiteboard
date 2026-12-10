/**
 * Super Admin browser stage only — persists state and exits without destructive cleanup.
 * Never disables QA user or archives module (no finally teardown).
 *
 * Supported: `node scripts/v73-pw-browser-run.js`
 */
import process from "node:process";
import {
  createFileAcceptanceStateStore,
  runAcceptancePipeline,
  TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH
} from "../lib/training-lms/acceptance-stages";
import { runV73SuperAdminBrowserStage } from "./training-lms-v73-stage-hooks";

const dryRun = !process.argv.includes("--live");
const stateFlag = process.argv.find((a) => a.startsWith("--state="));
const statePath = stateFlag?.slice("--state=".length) ?? TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH;
const store = createFileAcceptanceStateStore(statePath);

async function main(): Promise<void> {
  const state = await runAcceptancePipeline({
    store,
    handlers: {
      superAdminBrowser: () => runV73SuperAdminBrowserStage({ dryRun }),
      staffPlaywright: async () => {
        throw new Error("staff_playwright is not run from v73-pw-browser-run; use v73-pw-staff-resume.mjs");
      }
    },
    throughStage: "super_admin_browser",
    runCleanup: false
  });
  console.log(JSON.stringify({ ok: true, stage: "super_admin_browser", statePath: store.path, state }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});