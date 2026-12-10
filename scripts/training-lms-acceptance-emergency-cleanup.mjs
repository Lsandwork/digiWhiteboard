#!/usr/bin/env node
/**
 * Owner-only emergency QA teardown — bypasses staff-stage gate.
 * Normal acceptance must use runDestructiveQaCleanupPhase via v73-pw-staff-resume.mjs --cleanup.
 *
 * Usage:
 *   node scripts/training-lms-acceptance-emergency-cleanup.mjs --authorized-emergency [--live]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsxCli = path.join(here, "..", "node_modules", "tsx", "dist", "cli.mjs");
const cli = path.join(here, "training-lms-acceptance-emergency-cleanup-cli.ts");

const result = spawnSync(process.execPath, [tsxCli, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: path.join(here, "..")
});

process.exit(result.status === null ? 1 : result.status);