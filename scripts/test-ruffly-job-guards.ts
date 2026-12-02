import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRufflyEmailSendingEnabled, isRufflySmsSendingEnabled } from "../lib/ruffly/flags";
import {
  RUFFLY_CONTACT_CHANGE_MAX_AGE_MS,
  RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS,
  RUFFLY_REVIEW_SOURCE_MAX_AGE_MS,
  RUFFLY_RUNNING_LEASE_MS,
  RUFFLY_WEBHOOK_PROCESS_MAX_AGE_MS,
  isJobPastMaxAge,
  isReviewSourceFresh,
  isWithinRufflyCustomerSendWindow,
  nextRufflyCustomerSendWindowOpen,
  openingDisposition,
  quietHoursDeferPatch,
  staleRunningLeaseDecision,
  staleRunningLeasePatch
} from "../lib/ruffly/jobs/guards";
import { runReviewRequestFromCheckout } from "../lib/ruffly/jobs/review-request";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const DAY_MS = 24 * 60 * 60 * 1000;
const insideWindow = new Date("2026-07-15T17:00:00.000Z"); // 10:00 PDT

function reviewJob(createdAt: string, sourceEventAt = createdAt) {
  return {
    id: "review-job",
    created_at: createdAt,
    idempotency_key: "review_checkout:res-1",
    payload: {
      ownerId: "owner-1",
      reservationId: "res-1",
      serviceType: "daycare",
      sourceEventAt
    }
  };
}

assert.notEqual(RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS, RUFFLY_WEBHOOK_PROCESS_MAX_AGE_MS);
assert.notEqual(RUFFLY_WEBHOOK_PROCESS_MAX_AGE_MS, RUFFLY_CONTACT_CHANGE_MAX_AGE_MS);
assert.notEqual(RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS, RUFFLY_CONTACT_CHANGE_MAX_AGE_MS);
assert.equal(RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS, 48 * 60 * 60 * 1000);
assert.equal(RUFFLY_REVIEW_SOURCE_MAX_AGE_MS, 2 * 60 * 60 * 1000);
assert.equal(RUFFLY_RUNNING_LEASE_MS, 30 * 60 * 1000);

{
  const fiveHours = new Date(insideWindow.getTime() - 5 * 60 * 60 * 1000).toISOString();
  assert.equal(
    isJobPastMaxAge({ jobType: "review_request_from_checkout", createdAt: fiveHours }, insideWindow),
    false,
    "customer messages use 48h, so 5h is still eligible"
  );
  assert.equal(
    isJobPastMaxAge(
      { jobType: "gingr_webhook_process", createdAt: fiveHours, payload: { webhookType: "check_out" } },
      insideWindow
    ),
    false,
    "webhook replay uses its own 6h limit"
  );
  assert.equal(
    isJobPastMaxAge(
      { jobType: "gingr_webhook_process", createdAt: fiveHours, payload: { webhookType: "owner_edited" } },
      insideWindow
    ),
    true,
    "contact changes expire on their own shorter limit and are not reconciled"
  );
  assert.equal(
    openingDisposition(
      { jobType: "gingr_webhook_process", createdAt: fiveHours, payload: { webhookType: "reservation_form_edited" } },
      insideWindow
    ).kind,
    "cancel"
  );
  const freshContact = openingDisposition(
    {
      jobType: "gingr_webhook_process",
      createdAt: new Date(insideWindow.getTime() - 60 * 60 * 1000).toISOString(),
      payload: { webhookType: "owner_created" }
    },
    new Date("2026-07-15T15:00:00.000Z")
  );
  assert.deepEqual(freshContact, { kind: "run" });
}

{
  const age48 = new Date(insideWindow.getTime() - RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS).toISOString();
  const age48Plus = new Date(insideWindow.getTime() - RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS - 1).toISOString();
  assert.equal(isJobPastMaxAge({ jobType: "send_sms", createdAt: age48 }, insideWindow), false);
  assert.equal(isJobPastMaxAge({ jobType: "send_sms", createdAt: age48Plus }, insideWindow), true);
  assert.equal(isJobPastMaxAge({ jobType: "send_email", createdAt: age48Plus }, insideWindow), true);
  assert.equal(isJobPastMaxAge({ jobType: "review_request_from_checkout" }, insideWindow), true);
}

{
  const now = insideWindow.getTime();
  assert.equal(isReviewSourceFresh(new Date(now - RUFFLY_REVIEW_SOURCE_MAX_AGE_MS + 1).toISOString(), insideWindow), true);
  assert.equal(isReviewSourceFresh(new Date(now - RUFFLY_REVIEW_SOURCE_MAX_AGE_MS).toISOString(), insideWindow), false);
  assert.equal(isReviewSourceFresh(new Date(now - 3 * 60 * 60 * 1000).toISOString(), insideWindow), false);
  assert.equal(isReviewSourceFresh(null, insideWindow), false);
  assert.equal(isReviewSourceFresh(new Date(now + 2 * 60 * 1000).toISOString(), insideWindow), false);
  assert.equal(isReviewSourceFresh(new Date(now + 30_000).toISOString(), insideWindow), true);
}

{
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-01-15T16:59:00.000Z")), false);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-01-15T17:00:00.000Z")), true);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-01-16T03:59:00.000Z")), true);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-01-16T04:00:00.000Z")), false);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-07-15T15:59:00.000Z")), false);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-07-15T16:00:00.000Z")), true);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-07-16T02:59:00.000Z")), true);
  assert.equal(isWithinRufflyCustomerSendWindow(new Date("2026-07-16T03:00:00.000Z")), false);
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-01-15T16:30:00.000Z")).toISOString(), "2026-01-15T17:00:00.000Z");
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-01-16T04:00:00.000Z")).toISOString(), "2026-01-16T17:00:00.000Z");
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-07-15T15:30:00.000Z")).toISOString(), "2026-07-15T16:00:00.000Z");
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-07-16T03:00:00.000Z")).toISOString(), "2026-07-16T16:00:00.000Z");
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-03-08T09:30:00.000Z")).toISOString(), "2026-03-08T16:00:00.000Z");
  assert.equal(nextRufflyCustomerSendWindowOpen(new Date("2026-11-01T08:30:00.000Z")).toISOString(), "2026-11-01T17:00:00.000Z");
}

{
  const now = insideWindow;
  const lockedStale = new Date(now.getTime() - RUFFLY_RUNNING_LEASE_MS - 1).toISOString();
  const lockedExact = new Date(now.getTime() - RUFFLY_RUNNING_LEASE_MS).toISOString();
  const createdFresh = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const createdOld = new Date(now.getTime() - 3 * DAY_MS).toISOString();
  assert.equal(
    staleRunningLeaseDecision(
      { status: "running", jobType: "review_request_from_checkout", createdAt: createdFresh, lockedAt: lockedExact },
      now
    ),
    "leave"
  );
  assert.equal(
    staleRunningLeaseDecision(
      { status: "running", jobType: "review_request_from_checkout", createdAt: createdFresh, lockedAt: lockedStale },
      now
    ),
    "fail"
  );
  assert.equal(
    staleRunningLeaseDecision(
      { status: "running", jobType: "review_request_from_checkout", createdAt: createdOld, lockedAt: lockedStale },
      now
    ),
    "cancel"
  );
  assert.equal(
    staleRunningLeaseDecision(
      {
        status: "running",
        jobType: "gingr_webhook_process",
        createdAt: createdOld,
        lockedAt: lockedStale,
        payload: { webhookType: "owner_edited" }
      },
      now
    ),
    "cancel"
  );
  assert.equal(staleRunningLeasePatch("cancel", now).status, "cancelled");
  assert.equal(staleRunningLeasePatch("fail", now).status, "failed");
  assert.equal(quietHoursDeferPatch(now.toISOString(), now).status, "failed");
  assert.notEqual(staleRunningLeasePatch("cancel", now).status, "pending");
  assert.notEqual(staleRunningLeasePatch("fail", now).status, "pending");
  assert.notEqual(quietHoursDeferPatch(now.toISOString(), now).status, "pending");
  const overnightOld = openingDisposition(
    { jobType: "review_request_from_checkout", createdAt: createdOld },
    new Date("2026-07-15T10:00:00.000Z")
  );
  assert.equal(overnightOld.kind, "cancel");
}

async function main() {
  const createdAt = new Date(insideWindow.getTime() - 3 * DAY_MS).toISOString();
  let sends = 0;
  const outcome = await runReviewRequestFromCheckout({
    job: reviewJob(createdAt),
    now: insideWindow,
    smsSendingEnabled: true,
    smsConfigured: true,
    loadContact: async () => {
      throw new Error("contact lookup should not run");
    },
    canSend: async () => {
      throw new Error("consent should not run");
    },
    insertReviewRequest: async () => {
      throw new Error("audit insert should not run");
    },
    sendSms: async () => {
      sends += 1;
      throw new Error("send should not run");
    }
  });
  assert.equal(sends, 0, "3-day-old review job produces zero sends");
  assert.equal(outcome.sends, 0);
  assert.equal(outcome.action, "cancelled");
  assert.equal(outcome.reason, "max_age_exceeded");
  assert.equal(
    openingDisposition(
      { jobType: "review_request_from_checkout", createdAt, payload: { sourceEventAt: createdAt } },
      insideWindow
    )    .kind,
    "cancel"
  );

{
  const previousSecret = process.env.RUFFLY_TOKEN_SECRET;
  process.env.RUFFLY_TOKEN_SECRET = "ruffly-test-secret";
  try {
    const createdAt = new Date(insideWindow.getTime() - 30 * 60 * 1000).toISOString();
    const events: string[] = [];
    let sends = 0;
    const outcome = await runReviewRequestFromCheckout({
      job: reviewJob(createdAt),
      now: insideWindow,
      smsSendingEnabled: true,
      smsConfigured: true,
      loadContact: async () => ({ id: "contact-1", phone: "+15555550100", phone_normalized: "+15555550100" }),
      canSend: async () => ({ allowed: true }),
      insertReviewRequest: async (row) => {
        events.push("insert");
        assert.equal(row.idempotency_key, "review_checkout:res-1");
        return { ok: true };
      },
      sendSms: async () => {
        events.push("send");
        sends += 1;
      }
    });
    assert.deepEqual(events, ["insert", "send"]);
    assert.equal(sends, 1);
    assert.equal(outcome.action, "completed");
    assert.equal(outcome.sends, 1);

    const duplicateEvents: string[] = [];
    const duplicate = await runReviewRequestFromCheckout({
      job: reviewJob(createdAt),
      now: insideWindow,
      smsSendingEnabled: true,
      smsConfigured: true,
      loadContact: async () => ({ id: "contact-1", phone: "+15555550100", phone_normalized: "+15555550100" }),
      canSend: async () => ({ allowed: true }),
      insertReviewRequest: async () => {
        duplicateEvents.push("insert");
        return { ok: false, duplicate: true };
      },
      sendSms: async () => {
        duplicateEvents.push("send");
        throw new Error("duplicate insert must not send");
      }
    });
    assert.deepEqual(duplicateEvents, ["insert"]);
    assert.equal(duplicate.action, "duplicate");
    assert.equal(duplicate.sends, 0);

    let quietSends = 0;
    const quiet = await runReviewRequestFromCheckout({
      job: reviewJob(createdAt),
      now: new Date("2026-07-15T15:00:00.000Z"),
      smsSendingEnabled: true,
      smsConfigured: true,
      loadContact: async () => {
        throw new Error("quiet hours should not load a contact");
      },
      canSend: async () => ({ allowed: true }),
      insertReviewRequest: async () => {
        throw new Error("quiet hours should not insert");
      },
      sendSms: async () => {
        quietSends += 1;
      }
    });
    assert.equal(quietSends, 0);
    assert.equal(quiet.action, "deferred");
    assert.equal(quiet.sends, 0);

    let disabledSends = 0;
    const disabled = await runReviewRequestFromCheckout({
      job: reviewJob(createdAt),
      now: insideWindow,
      smsSendingEnabled: false,
      smsConfigured: true,
      loadContact: async () => ({ id: "contact-1", phone: "+15555550100", phone_normalized: "+15555550100" }),
      canSend: async () => ({ allowed: true }),
      insertReviewRequest: async () => ({ ok: true }),
      sendSms: async () => {
        disabledSends += 1;
      }
    });
    assert.equal(disabledSends, 0);
    assert.equal(disabled.sends, 0);
    assert.equal(disabled.action, "completed");
  } finally {
    if (previousSecret === undefined) delete process.env.RUFFLY_TOKEN_SECRET;
    else process.env.RUFFLY_TOKEN_SECRET = previousSecret;
  }
}

{
  const keys = ["RUFFLY_ENABLED", "RUFFLY_SENDING_SMS_ENABLED", "RUFFLY_SENDING_EMAIL_ENABLED"] as const;
  const previous = keys.map((key) => [key, process.env[key]] as const);
  for (const key of keys) delete process.env[key];
  try {
    assert.equal(isRufflySmsSendingEnabled(), false);
    assert.equal(isRufflyEmailSendingEnabled(), false);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const flags = read("lib/ruffly/flags.ts");
  assert.match(flags, /envFlag\("RUFFLY_SENDING_SMS_ENABLED", false\)/);
  assert.match(flags, /envFlag\("RUFFLY_SENDING_EMAIL_ENABLED", false\)/);
}

{
  const jobs = read("lib/ruffly/queue/jobs.ts");
  const processor = read("lib/ruffly/jobs/processor.ts");
  const ingest = read("lib/integrations/gingr/webhooks/process.ts");
  assert.match(jobs, /\.in\("status", \["pending", "failed"\]\)/);
  assert.match(jobs, /isReviewSourceFresh/);
  const recoverStart = jobs.indexOf("export async function recoverStaleRunningRufflyJobs");
  assert.ok(recoverStart > 0);
  assert.doesNotMatch(jobs.slice(recoverStart), /status:\s*"pending"/);
  assert.match(processor, /openingDisposition/);
  assert.match(processor, /runReviewRequestFromCheckout/);
  assert.match(processor, /recoverStaleRunningRufflyJobs/);
  assert.doesNotMatch(processor, /status:\s*"pending"/);
  assert.match(ingest, /sourceEventAt: event\.created_at/);
  assert.doesNotMatch(processor, /gingr\/sync\/reconcile/);
}

}

main()
  .then(() => {
    console.log("ruffly job guard tests passed");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
