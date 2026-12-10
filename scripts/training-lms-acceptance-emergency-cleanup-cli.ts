import process from "node:process";
import {
  createFileAcceptanceStateStore,
  runEmergencyDestructiveQaCleanup,
  TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH
} from "../lib/training-lms/acceptance-stages";
import { createDryRunDestructiveQaCleanupActions } from "./training-lms-acceptance-cleanup-actions";

const args = process.argv.slice(2);
const authorized = args.includes("--authorized-emergency");
const dryRun = !args.includes("--live");
const stateFlag = args.find((a) => a.startsWith("--state="));
const statePath = stateFlag?.slice("--state=".length) ?? TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH;

async function main(): Promise<void> {
  const store = createFileAcceptanceStateStore(statePath);
  const actions = createDryRunDestructiveQaCleanupActions((line) => console.log(`[emergency] ${line}`));
  await runEmergencyDestructiveQaCleanup(store, actions, { authorizedEmergency: authorized });
  console.log(JSON.stringify({ ok: true, emergency: true, dryRun, stateCleared: true }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});