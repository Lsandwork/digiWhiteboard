#!/usr/bin/env node
/**
 * Training LMS v73 — resume staff stage + guarded cleanup (supported entrypoint).
 *
 * Usage:
 *   node scripts/v73-pw-staff-resume.mjs [--live] [--cleanup] [--cleanup-only]
 *
 * Destructive cleanup runs only when staffStageComplete is true in persisted state.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsxCli = path.join(here, "..", "node_modules", "tsx", "dist", "cli.mjs");
const cli = path.join(here, "v73-pw-staff-resume-cli.ts");

const result = spawnSync(process.execPath, [tsxCli, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: path.join(here, "..")
});

process.exit(result.status === null ? 1 : result.status);