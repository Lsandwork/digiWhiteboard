/**
 * Run two consecutive TL Digi Board Gingr sync cycles (same path as cron).
 * Requires service Supabase + TL_GINGR_KEY or GINGR_API_KEY in env.
 *
 * Usage: npx tsx scripts/run-tl-digi-board-sync-twice.ts
 */
import assert from "node:assert/strict";
import { getTlDigiBoardSnapshot } from "../lib/tl-digi-board/server";
import { isTlGingrKeyConfigured } from "../lib/tl-digi-board/gingr-auth";
import { getServiceSupabase } from "../lib/supabase/server";

const GAP_MS = 8_000;

async function runOnce(label: string) {
  const supabase = getServiceSupabase({ timeoutMs: 60_000 });
  const started = Date.now();
  const snapshot = await getTlDigiBoardSnapshot(supabase, { forceRefresh: true });
  const elapsed = Date.now() - started;
  console.log(
    JSON.stringify({
      label,
      elapsedMs: elapsed,
      generatedAt: snapshot.generatedAt,
      lastSuccessfulSyncAt: snapshot.meta.lastSuccessfulSyncAt,
      lastAttemptAt: snapshot.meta.lastAttemptAt,
      syncSucceeded: snapshot.meta.gingrSyncHealth !== "connection_issue" || Boolean(snapshot.meta.lastSuccessfulSyncAt),
      gingrSyncHealth: snapshot.meta.gingrSyncHealth,
      medicationCount: snapshot.medications.length,
      remaining: snapshot.summary.remaining,
      lastError: snapshot.meta.lastError ? String(snapshot.meta.lastError).slice(0, 200) : null
    })
  );
  return snapshot;
}

async function main() {
  if (!isTlGingrKeyConfigured()) {
    console.error("BLOCKED: TL_GINGR_KEY or GINGR_API_KEY not set in this environment.");
    process.exit(2);
  }
  const first = await runOnce("cycle_1");
  assert.ok(first.meta.lastAttemptAt, "cycle_1 must record lastAttemptAt");
  await new Promise((r) => setTimeout(r, GAP_MS));
  const second = await runOnce("cycle_2");
  assert.ok(second.meta.lastAttemptAt, "cycle_2 must record lastAttemptAt");
  const ok =
    Boolean(second.meta.lastSuccessfulSyncAt) &&
    second.meta.medicationsHealth !== "error" &&
    !second.meta.lastError;
  console.log(JSON.stringify({ ok, cycles: 2, gapMs: GAP_MS }));
  if (!ok) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});