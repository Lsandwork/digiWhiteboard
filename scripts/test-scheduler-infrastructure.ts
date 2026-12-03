import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jobsForTick, SCHEDULER_JOBS } from "../lib/scheduler/catalog";
import { isValidActivationCutoff, rufflyTransitionAllowed, SCHEDULER_ACTIVATION_FLOOR_ISO } from "../lib/scheduler/eligibility";
import { isCustomerJobsEnabled, isSchedulerEnabled } from "../lib/scheduler/flags";
import { claimMemoryLock } from "../lib/scheduler/memory-lock";
import { retryDelayMs, SCHEDULER_MAX_ATTEMPTS, shouldRetryDispatch } from "../lib/scheduler/retry";
import { runSchedulerTick } from "../lib/scheduler/run-tick";
import { signSchedulerBody, verifySchedulerRequest } from "../lib/scheduler/signature";

async function main() {
const quietMinute = new Date("2026-12-03T03:07:00.000Z");
const rufflyMinute = new Date("2026-12-03T03:05:00.000Z");
const validCutoff = "2026-12-03T00:00:00.000Z";
const historicalCreatedAt = "2026-08-13T19:25:00.000Z";

assert.equal(isSchedulerEnabled(undefined), false);
assert.equal(isSchedulerEnabled(""), false);
assert.equal(isSchedulerEnabled("false"), false);
assert.equal(isSchedulerEnabled("FALSE"), false);
assert.equal(isSchedulerEnabled("1"), false);
assert.equal(isSchedulerEnabled(" true "), true);
assert.equal(isCustomerJobsEnabled(undefined), false);
assert.equal(isCustomerJobsEnabled("true"), true);

assert.deepEqual(
  jobsForTick({
    now: quietMinute,
    schedulerEnabled: false,
    customerJobsEnabled: true,
    customerCutoff: validCutoff
  }).map((job) => job.id),
  []
);

const automaticOnly = jobsForTick({
  now: quietMinute,
  schedulerEnabled: true,
  customerJobsEnabled: false,
  customerCutoff: validCutoff
}).map((job) => job.id);
assert.deepEqual(automaticOnly, ["live-fleet-sync", "tl-digi-board-sync"]);
assert.equal(automaticOnly.includes("ruffly-jobs"), false);
assert.equal(automaticOnly.includes("route-eta-alerts"), false);

const withCustomer = jobsForTick({
  now: rufflyMinute,
  schedulerEnabled: true,
  customerJobsEnabled: true,
  customerCutoff: validCutoff
}).map((job) => job.id);
assert.equal(withCustomer.includes("ruffly-jobs"), true);
assert.equal(withCustomer.includes("route-eta-alerts"), true);

const customerWithoutCutoff = jobsForTick({
  now: rufflyMinute,
  schedulerEnabled: true,
  customerJobsEnabled: true,
  customerCutoff: null
}).map((job) => job.id);
assert.equal(customerWithoutCutoff.includes("ruffly-jobs"), false);

const customerBeforeFloor = jobsForTick({
  now: rufflyMinute,
  schedulerEnabled: true,
  customerJobsEnabled: true,
  customerCutoff: "2026-08-01T00:00:00.000Z"
}).map((job) => job.id);
assert.equal(customerBeforeFloor.includes("ruffly-jobs"), false);
assert.equal(
  jobsForTick({
    now: new Date("2026-12-03T02:00:00.000Z"),
    schedulerEnabled: true,
    customerJobsEnabled: true,
    customerCutoff: validCutoff
  }).some((job) => job.id === "system-health-audit"),
  false
);
assert.equal(SCHEDULER_JOBS.find((job) => job.id === "system-health-audit")?.classification, "manual");
assert.equal(isValidActivationCutoff(null), false);
assert.equal(isValidActivationCutoff("2026-10-01T00:00:00.000Z"), false);
assert.equal(isValidActivationCutoff(SCHEDULER_ACTIVATION_FLOOR_ISO), true);

assert.equal(
  rufflyTransitionAllowed({
    from: "running",
    to: "pending",
    createdAt: historicalCreatedAt,
    cutoff: null
  }),
  false
);
assert.equal(
  rufflyTransitionAllowed({
    from: "running",
    to: "failed",
    createdAt: historicalCreatedAt,
    cutoff: validCutoff
  }),
  false
);
assert.equal(
  rufflyTransitionAllowed({
    from: "pending",
    to: "running",
    createdAt: historicalCreatedAt,
    cutoff: validCutoff
  }),
  false
);
assert.equal(
  rufflyTransitionAllowed({
    from: "running",
    to: "cancelled",
    createdAt: historicalCreatedAt,
    cutoff: null
  }),
  true
);
assert.equal(
  rufflyTransitionAllowed({
    from: "running",
    to: "pending",
    createdAt: "2026-12-04T00:00:00.000Z",
    cutoff: validCutoff
  }),
  false
);
assert.equal(
  rufflyTransitionAllowed({
    from: "pending",
    to: "running",
    createdAt: "2026-12-04T00:00:00.000Z",
    cutoff: validCutoff
  }),
  true
);

const locks: Parameters<typeof claimMemoryLock>[0] = [];
const first = claimMemoryLock(locks, {
  idempotencyKey: "live-fleet-sync:2026-12-03T03:07",
  jobId: "live-fleet-sync",
  nowMs: 1_000,
  deadlineMs: 5_000
});
const overlap = claimMemoryLock(locks, {
  idempotencyKey: "live-fleet-sync:2026-12-03T03:08",
  jobId: "live-fleet-sync",
  nowMs: 1_100,
  deadlineMs: 6_000
});
const sameKey = claimMemoryLock(locks, {
  idempotencyKey: "live-fleet-sync:2026-12-03T03:07",
  jobId: "live-fleet-sync",
  nowMs: 6_000,
  deadlineMs: 9_000
});
const nextSlot = claimMemoryLock(locks, {
  idempotencyKey: "live-fleet-sync:2026-12-03T03:08",
  jobId: "live-fleet-sync",
  nowMs: 6_000,
  deadlineMs: 9_000
});
assert.equal(first, true);
assert.equal(overlap, false);
assert.equal(sameKey, false);
assert.equal(nextSlot, true);
assert.equal(locks.find((row) => row.idempotencyKey.endsWith("03:07"))?.status, "failed");
assert.equal(locks.filter((row) => row.status === "running").length, 1);

assert.equal(retryDelayMs(1), 250);
assert.equal(retryDelayMs(2), 500);
assert.equal(retryDelayMs(SCHEDULER_MAX_ATTEMPTS), 0);
assert.equal(shouldRetryDispatch({ status: 500, attempt: 1 }), true);
assert.equal(shouldRetryDispatch({ status: 401, attempt: 1 }), false);
assert.equal(shouldRetryDispatch({ status: null, attempt: SCHEDULER_MAX_ATTEMPTS }), false);

let fetches = 0;
const disabled = await runSchedulerTick({
  cronEnabled: "false",
  secret: "dispatch-secret",
  dispatchUrl: "https://staff.ruffops.com/api/internal/scheduler/dispatch",
  now: quietMinute,
  fetchImpl: async () => {
    fetches += 1;
    return new Response("no");
  }
});
assert.equal(disabled.dispatched, false);
assert.equal(disabled.code, "disabled");
assert.equal(fetches, 0);

const missingSecret = await runSchedulerTick({
  cronEnabled: "true",
  secret: "  ",
  dispatchUrl: "https://staff.ruffops.com/api/internal/scheduler/dispatch",
  now: quietMinute,
  fetchImpl: async () => {
    fetches += 1;
    return new Response("no");
  }
});
assert.equal(missingSecret.code, "misconfigured");
assert.equal(fetches, 0);

const secret = "dispatch-secret";
const now = quietMinute;
let seenSignature = "";
let attempts = 0;
const signed = await runSchedulerTick({
  cronEnabled: "true",
  secret,
  dispatchUrl: "https://staff.ruffops.com/api/internal/scheduler/dispatch",
  now,
  sleep: async () => undefined,
  fetchImpl: async (request) => {
    attempts += 1;
    seenSignature = request.headers.get("x-scheduler-signature") ?? "";
    const body = await request.clone().text();
    const verdict = await verifySchedulerRequest({
      secret,
      timestamp: request.headers.get("x-scheduler-timestamp"),
      signature: seenSignature,
      body,
      nowMs: now.getTime()
    });
    assert.equal(verdict, "ok");
    assert.equal(request.headers.get("authorization"), null);
    return new Response(null, { status: attempts === 1 ? 500 : 200 });
  }
});
assert.equal(signed.code, "ok");
assert.equal(signed.attempts, 2);
assert.equal(attempts, 2);

const unauthorized = await runSchedulerTick({
  cronEnabled: "true",
  secret,
  dispatchUrl: "https://staff.ruffops.com/api/internal/scheduler/dispatch",
  now,
  sleep: async () => undefined,
  fetchImpl: async () => new Response(null, { status: 401 })
});
assert.equal(unauthorized.attempts, 1);
assert.equal(unauthorized.code, "unauthorized");

const body = JSON.stringify({ slot: "2026-12-03T03:07" });
const timestamp = String(Math.floor(now.getTime() / 1000));
const signature = await signSchedulerBody(secret, timestamp, body);
assert.equal(
  await verifySchedulerRequest({
    secret,
    timestamp,
    signature: `${signature.slice(0, -1)}${signature.endsWith("0") ? "1" : "0"}`,
    body,
    nowMs: now.getTime()
  }),
  "mismatch"
);
assert.equal(
  await verifySchedulerRequest({
    secret: "",
    timestamp,
    signature,
    body,
    nowMs: now.getTime()
  }),
  "unconfigured"
);
assert.equal(
  await verifySchedulerRequest({
    secret,
    timestamp: "1000000000",
    signature,
    body,
    nowMs: now.getTime()
  }),
  "stale"
);

const appWrangler = readFileSync("wrangler.jsonc", "utf8");
const schedulerWrangler = readFileSync("workers/scheduler/wrangler.jsonc", "utf8");
const appEntry = readFileSync("custom-worker.ts", "utf8");
const workerEntry = readFileSync("workers/scheduler/src/index.ts", "utf8");
const migration = readFileSync("supabase/migrations/121_scheduler_execution_locks.sql", "utf8");
assert.match(appWrangler, /"triggers": \{ "crons": \[\] \}/);
assert.match(appWrangler, /"CLOUDFLARE_CRONS_ENABLED": "false"/);
assert.doesNotMatch(appEntry, /scheduled\s*\(/);
assert.doesNotMatch(appEntry, /from ["'][^"']*scheduler/);
assert.doesNotMatch(appEntry, /runSchedulerTick/);
assert.match(schedulerWrangler, /"CLOUDFLARE_CRONS_ENABLED": "false"/);
assert.match(schedulerWrangler, /"crons": \["\* \* \* \* \*"\]/);
assert.match(schedulerWrangler, /"required": \["SCHEDULER_DISPATCH_SECRET"\]/);
assert.doesNotMatch(workerEntry, /next\/server|@supabase|ruffly_job_queue|processRufflyJobs/);
assert.match(migration, /unique_violation/);
assert.match(migration, /force row level security/);
assert.match(migration, /revoke all on table public.scheduler_execution_locks from public, anon, authenticated/);
assert.doesNotMatch(migration, /grant [^;]* to anon/i);
assert.doesNotMatch(migration, /grant [^;]* to authenticated/i);
assert.doesNotMatch(migration, /update public\.ruffly_job_queue/i);
assert.match(migration, /new\.status = 'pending'/);
assert.match(migration, /return null/);
assert.doesNotMatch(readFileSync("supabase/migrations/120_live_transition_dogs_public_read.sql", "utf8"), /scheduler_execution_locks/);

console.log("test-scheduler-infrastructure: ok");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
