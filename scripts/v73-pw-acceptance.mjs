#!/usr/bin/env node
/**
 * Training LMS v73 — full acceptance pipeline (supported entrypoint).
 *
 * Do not use ad-hoc copies under /tmp; they skip the repo state machine and cleanup guards.
 *
 * Usage:
 *   node scripts/v73-pw-acceptance.mjs [--dry-run] [--cleanup] [--state=.acceptance/training-lms-pipeline-state.json]
 *
 * --live     Owner-authorized production API / Playwright (default is dry-run)
 * --cleanup  Run destructive QA teardown after staff stage (guarded by staffStageComplete)
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsxCli = path.join(here, "..", "node_modules", "tsx", "dist", "cli.mjs");
const cli = path.join(here, "v73-pw-acceptance-cli.ts");

const result = spawnSync(process.execPath, [tsxCli, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: path.join(here, "..")
});

process.exit(result.status === null ? 1 : result.status);