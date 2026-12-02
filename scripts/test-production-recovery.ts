import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import { chooseReusableTransitionDog, isUnsignedNoiseWebhook, webhookErrorMessage } from "../lib/gingr-webhook-recovery";

const noon = new Date("2026-12-02T12:05:00.000Z");
const due = jobsDueAt(noon);
assert.ok(due.every((job) => job.runAutomatically));
assert.ok(due.some((job) => job.id === "live-fleet-sync"));
assert.ok(due.some((job) => job.id === "webhook-reconcile"));
assert.ok(due.some((job) => job.id === "track-incidents-sync"));
assert.equal(due.some((job) => job.id === "route-eta-alerts"), false);
assert.equal(due.some((job) => job.id === "fitdog-sync"), false);
assert.equal(due.some((job) => job.id === "ruffly-jobs"), false);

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

console.log("production recovery checks passed");
