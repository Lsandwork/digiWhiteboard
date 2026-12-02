import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  CLOUDFLARE_DISPATCH_CRON,
  CLOUDFLARE_FREE_CRON_TRIGGER_LIMIT,
  heldJobs,
  isJobDue,
  jobsDueAt,
  SCHEDULED_JOBS,
  slotKey
} from "../lib/cloudflare-schedule";
import { selectFitdogCronMode, shouldBackoffFitdogSync } from "../lib/fitdog-ops/sync-guard";
import { sanitizeLiveTransitionRawPayload } from "../lib/live-transition-public";
import { checkoutPreservePatch, decideCheckoutReapply } from "../lib/gingr-webhook-reconcile";
import { chooseReusableTransitionDog, isUnsignedNoiseWebhook, webhookErrorMessage, withFastPathDisplay } from "../lib/gingr-webhook-recovery";
import { resolveLockClaim, scheduledJobMayRun } from "../lib/scheduled-job-lock";

const noon = new Date("2026-12-02T12:05:00.000Z");
const due = jobsDueAt(noon);
assert.ok(due.every((job) => job.runAutomatically));
assert.ok(due.some((job) => job.id === "live-fleet-sync"));
assert.ok(due.some((job) => job.id === "webhook-reconcile"));
assert.ok(due.some((job) => job.id === "track-incidents-sync"));
assert.equal(due.some((job) => job.id === "route-eta-alerts"), false);
assert.equal(due.some((job) => job.id === "fitdog-sync"), false);
assert.equal(due.some((job) => job.id === "ruffly-jobs"), false);
assert.equal(due.some((job) => job.id === "system-health-audit"), false);
assert.equal(jobsDueAt(new Date("2026-12-02T02:00:00.000Z")).some((job) => job.id === "system-health-audit"), false);
assert.equal(jobsDueAt(new Date("2026-12-02T14:00:00.000Z")).some((job) => job.id === "system-health-audit"), false);
assert.equal(heldJobs().some((job) => job.id === "system-health-audit"), true);
const healthCron = readFileSync("app/api/cron/system-health-audit/route.ts", "utf8");
assert.match(healthCron, /autoFix:\s*false/);
const healthManual = readFileSync("app/api/admin/system-health/route.ts", "utf8");
assert.match(healthManual, /auto_fix !== false/);

const held = heldJobs();
assert.ok(held.length > 0);
assert.ok(held.every((job) => job.heldBecause));
assert.equal(SCHEDULED_JOBS.filter((job) => job.runAutomatically).length <= 8, true);
assert.equal(CLOUDFLARE_FREE_CRON_TRIGGER_LIMIT >= 1, true);
assert.equal(CLOUDFLARE_DISPATCH_CRON, "* * * * *");

const rootWrangler = readFileSync("wrangler.jsonc", "utf8");
assert.match(rootWrangler, /"crons": \[\]/, "the OpenNext Worker must not own a cron; preview deploy hits CPU error 10021");
const scheduleWrangler = readFileSync("workers/schedule/wrangler.jsonc", "utf8");
assert.match(scheduleWrangler, /"crons": \["\* \* \* \* \*"\]/);
assert.match(scheduleWrangler, /CLOUDFLARE_CRONS_ENABLED": "false"/);
const scheduleWorker = readFileSync("workers/schedule/worker.js", "utf8");
assert.match(scheduleWorker, /CLOUDFLARE_CRONS_ENABLED !== "true"/);
assert.doesNotMatch(scheduleWorker, /sms|email|notify/i);

const fleet = SCHEDULED_JOBS.find((job) => job.id === "live-fleet-sync");
assert.ok(fleet);
assert.equal(isJobDue(fleet, noon), true);
assert.equal(slotKey(new Date("2026-12-02T12:05:40.000Z")), "2026-12-02T12:05");
assert.equal(slotKey(new Date("2026-12-02T12:06:00.000Z")), "2026-12-02T12:06");

assert.equal(selectFitdogCronMode(null, 10), "reconciliation");
assert.equal(selectFitdogCronMode(null, 11), "incremental");
assert.equal(selectFitdogCronMode("backfill", 11), "backfill");

const now = Date.parse("2026-12-02T18:00:00.000Z");
assert.equal(
  shouldBackoffFitdogSync({
    status: "failed",
    message: "Fitdog OAuth failed (403). Check employee credentials.",
    finishedAt: "2026-12-02T17:00:00.000Z",
    now
  }),
  true
);
assert.equal(
  shouldBackoffFitdogSync({
    status: "failed",
    message: "Fitdog OAuth failed (403). Check employee credentials.",
    finishedAt: "2026-11-25T07:56:13.284Z",
    now
  }),
  false
);
assert.equal(
  shouldBackoffFitdogSync({
    status: "completed",
    message: "Fitdog OAuth failed (403). Check employee credentials.",
    finishedAt: "2026-12-02T17:30:00.000Z",
    now
  }),
  false
);

assert.equal(isUnsignedNoiseWebhook("reservation_confirmed"), true);
assert.equal(isUnsignedNoiseWebhook("checking_out"), false);
assert.equal(webhookErrorMessage({ message: "duplicate key value violates unique constraint" }), "duplicate key value violates unique constraint");
assert.equal(webhookErrorMessage("nope"), "Webhook processing failed.");

const hiddenSameReservation = chooseReusableTransitionDog(
  { hidden: true, display_status: "removed", gingr_reservation_id: "res-1" },
  "res-1"
);
assert.equal(hiddenSameReservation?.gingr_reservation_id, "res-1");

const hiddenOtherAnimal = chooseReusableTransitionDog(
  { hidden: true, display_status: "checking_out", gingr_reservation_id: "res-old" },
  "res-new"
);
assert.equal(hiddenOtherAnimal, null);

const visible = chooseReusableTransitionDog(
  { hidden: false, display_status: "checking_out", gingr_reservation_id: "res-1" },
  "res-1"
);
assert.ok(visible);

const expiredExisting = {
  hidden: false,
  display_status: "checking_out",
  display_until: "2026-12-02T12:00:00.000Z",
  status_started_at: "2026-12-02T11:50:00.000Z",
  completed_at: null,
  current_status: "checking_out"
};
const expiredWrite = withFastPathDisplay(
  { hidden: false, display_until: "2026-12-02T12:20:00.000Z", status_started_at: "2026-12-02T12:10:00.000Z", display_status: "checking_out" },
  expiredExisting,
  "checking_out",
  new Date("2026-12-02T12:10:00.000Z")
);
assert.equal("hidden" in expiredWrite, false);
assert.equal("display_until" in expiredWrite, false);
assert.equal("status_started_at" in expiredWrite, false);
assert.equal(
  decideCheckoutReapply({
    verified: true,
    createdAt: "2026-12-02T11:50:00.000Z",
    now: new Date("2026-12-02T12:10:00.000Z"),
    existing: { hidden: false, display_status: "checking_out", display_until: "2026-12-02T12:00:00.000Z" }
  }).action,
  "skip"
);

const hiddenExisting = {
  hidden: true,
  display_status: "removed",
  display_until: "2026-12-02T12:00:00.000Z",
  status_started_at: "2026-12-02T11:55:00.000Z",
  completed_at: null,
  current_status: "checking_out"
};
const hiddenWrite = withFastPathDisplay(
  { hidden: false, display_until: "2026-12-02T12:20:00.000Z", display_status: "checking_out", status_started_at: "2026-12-02T12:08:00.000Z" },
  hiddenExisting,
  "checking_out",
  new Date("2026-12-02T12:08:00.000Z")
);
assert.equal("hidden" in hiddenWrite, false);
assert.equal("display_until" in hiddenWrite, false);
assert.equal("display_status" in hiddenWrite, false);
const hiddenDecision = decideCheckoutReapply({
  verified: true,
  createdAt: "2026-12-02T12:05:00.000Z",
  now: new Date("2026-12-02T12:08:00.000Z"),
  existing: { hidden: true, display_status: "removed", display_until: "2026-12-02T12:00:00.000Z" }
});
assert.equal(hiddenDecision.action, "preserve");
if (hiddenDecision.action === "preserve") {
  assert.equal(hiddenDecision.hidden, true);
  assert.equal(hiddenDecision.displayUntil, "2026-12-02T12:00:00.000Z");
}
const preservePatch = checkoutPreservePatch(
  { animal_name: "Ada", owner_name: null, photo_url: null, room: null, gingr_animal_id: "a1" },
  "2026-12-02T12:08:00.000Z"
);
assert.equal("hidden" in preservePatch, false);
assert.equal("display_until" in preservePatch, false);
assert.equal("display_status" in preservePatch, false);

assert.deepEqual(
  decideCheckoutReapply({
    verified: false,
    createdAt: "2026-12-02T12:08:00.000Z",
    now: new Date("2026-12-02T12:09:00.000Z"),
    existing: null
  }),
  { action: "skip", reason: "unverified" }
);
const openApply = decideCheckoutReapply({
  verified: true,
  createdAt: "2026-12-02T12:00:00.000Z",
  now: new Date("2026-12-02T12:05:00.000Z"),
  existing: { hidden: false, display_status: "checking_out", display_until: "2026-12-02T12:10:00.000Z" }
});
assert.equal(openApply.action, "apply");
if (openApply.action === "apply") {
  assert.equal(openApply.statusStartedAt, "2026-12-02T12:00:00.000Z");
  assert.equal(openApply.displayUntil, "2026-12-02T12:10:00.000Z");
}

const refused = resolveLockClaim({
  insertErrorCode: "42P01",
  readFailed: false,
  existing: null,
  stealPersisted: false,
  now: Date.parse("2026-12-02T12:00:00.000Z")
});
assert.equal(refused.claimed, false);
assert.equal(scheduledJobMayRun(refused), false);
const unread = resolveLockClaim({
  insertErrorCode: "23505",
  readFailed: true,
  existing: null,
  stealPersisted: true,
  now: Date.parse("2026-12-02T12:00:00.000Z")
});
assert.equal(scheduledJobMayRun(unread), false);
const freshConflict = resolveLockClaim({
  insertErrorCode: "23505",
  readFailed: false,
  existing: { locked_at: "2026-12-02T11:59:30.000Z", finished_at: null },
  stealPersisted: true,
  now: Date.parse("2026-12-02T12:00:00.000Z")
});
assert.equal(freshConflict.claimed, false);
const stolen = resolveLockClaim({
  insertErrorCode: "23505",
  readFailed: false,
  existing: { locked_at: "2026-12-02T11:57:00.000Z", finished_at: null },
  stealPersisted: true,
  now: Date.parse("2026-12-02T12:00:00.000Z")
});
assert.equal(stolen.claimed, true);

const syntheticGingrPayload = {
  webhook_type: "checking_out",
  entity_id: "res-9",
  entity_type: "reservation",
  signature: "sig-secret",
  source: "gingr_webhook",
  event_timestamp: "2026-12-02T12:00:00.000Z",
  basket_added_by: "staff-user-42",
  entity_data: {
    owner_email: "owner@example.com",
    owner_phone: "555-0100",
    owner_address: "123 Main St",
    medical_notes: "Takes medication twice daily",
    name: "Jane Owner",
    added_to_basket: true,
    animal: { name: "Ada", breed: "Poodle", owner: { email: "owner@example.com" } },
    reservation: { status_string: "Checking Out", owner_phone: "555-0100" }
  }
};
const storedPayload = sanitizeLiveTransitionRawPayload(syntheticGingrPayload);
const storedJson = JSON.stringify(storedPayload);
for (const secret of ["sig-secret", "owner@example.com", "555-0100", "123 Main St", "Takes medication twice daily", "Jane Owner", "staff-user-42"]) {
  assert.equal(storedJson.includes(secret), false, `board raw_payload kept ${secret}`);
}
assert.equal(storedPayload?.webhook_type, "checking_out");
assert.equal(storedPayload?.source, "gingr_webhook");
assert.equal(storedPayload?.event_timestamp, "2026-12-02T12:00:00.000Z");
assert.equal(storedPayload?.basket_added_by, true);
const storedEntity = storedPayload?.entity_data as Record<string, unknown>;
assert.equal(storedEntity.added_to_basket, true);
assert.equal("owner_email" in storedEntity, false);
assert.equal("name" in storedEntity, false);
const storedAnimal = storedEntity.animal as Record<string, unknown>;
assert.equal(storedAnimal.name, "Ada");
assert.equal(storedAnimal.breed, "Poodle");
assert.equal("owner" in storedAnimal, false);
assert.match(readFileSync("app/api/gingr/webhook/route.ts", "utf8"), /sanitizeLiveTransitionRawPayload\(\{ \.\.\.payload, \.\.\.extra \}\)/);
assert.match(readFileSync("lib/gingr-webhook-reconcile.ts", "utf8"), /sanitizeLiveTransitionRawPayload/);
assert.match(readFileSync("lib/gingr-board-sync.ts", "utf8"), /sanitizeLiveTransitionRawPayload/);
assert.equal(existsSync("supabase/migrations/120_live_transition_dogs_public_read.sql"), false);

assert.equal(existsSync("supabase/migrations/119_scheduled_job_locks.sql"), true);
assert.equal(existsSync("supabase/migrations/118_scheduled_job_locks.sql"), false);
const lockSource = readFileSync("lib/scheduled-job-lock.ts", "utf8");
assert.doesNotMatch(lockSource, /memoryLocks/);
assert.match(lockSource, /migration 119/);

console.log("production recovery checks passed");
