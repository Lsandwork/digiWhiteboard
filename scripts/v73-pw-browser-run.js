#!/usr/bin/env node
/**
 * Training LMS v73 — Super Admin browser stage only (supported entrypoint).
 *
 * Persists pipeline state for staff-resume. Never runs destructive QA cleanup.
 * Unsupported: /tmp/v73-pw-browser-run.js one-offs.
 *
 * Usage: node scripts/v73-pw-browser-run.js [--live] [--state=...]
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const here = __dirname;
const tsxCli = path.join(here, "..", "node_modules", "tsx", "dist", "cli.mjs");
const cli = path.join(here, "v73-pw-browser-run-cli.ts");

const result = spawnSync(process.execPath, [tsxCli, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: path.join(here, "..")
});

process.exit(result.status === null ? 1 : result.status);