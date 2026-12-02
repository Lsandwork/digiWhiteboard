import {
  isJobPastMaxAge,
  isWithinRufflyCustomerSendWindow,
  nextRufflyCustomerSendWindowOpen,
  reviewRequestIdempotencyKey
} from "@/lib/ruffly/jobs/guards";
import { rufflyReviewPath } from "@/lib/ruffly/public-url";
import { hashToken, newOpaqueToken, signRufflyToken } from "@/lib/ruffly/tokens/signed-token";

export type ReviewRequestJob = {
  id: string;
  created_at?: unknown;
  idempotency_key?: string | null;
  payload?: Record<string, unknown> | null;
};

export type ReviewSendAttempt = {
  to: string;
  body: string;
  idempotencyKey: string;
};

export type ReviewInsertResult = { ok: true } | { ok: false; duplicate: boolean; error?: string };

export type ReviewJobOutcome =
  | { action: "cancelled"; reason: "max_age_exceeded"; sends: 0 }
  | { action: "deferred"; reason: "quiet_hours"; runAfter: string; sends: 0 }
  | { action: "skipped"; reason: string; sends: 0 }
  | { action: "duplicate"; reason: "review_request_exists"; sends: 0 }
  | { action: "completed"; sends: number };

const NONE = 0 as const;

/**
 * Customer review SMS. Age and quiet hours run before any audit insert.
 * The audit row is inserted with a unique idempotency key, and SMS is sent
 * only when that insert wins.
 */
export async function runReviewRequestFromCheckout(input: {
  job: ReviewRequestJob;
  now?: Date;
  loadContact: (ownerId: string) => Promise<{ id: string; phone?: string | null; phone_normalized?: string | null } | null>;
  canSend: (contactId: string) => Promise<{ allowed: boolean; reason?: string }>;
  insertReviewRequest: (row: Record<string, unknown>) => Promise<ReviewInsertResult>;
  sendSms: (attempt: ReviewSendAttempt) => Promise<void>;
  smsSendingEnabled: boolean;
  smsConfigured: boolean;
}): Promise<ReviewJobOutcome> {
  const now = input.now ?? new Date();
  const payload = input.job.payload ?? {};
  if (
    isJobPastMaxAge(
      { jobType: "review_request_from_checkout", createdAt: input.job.created_at, payload },
      now
    )
  ) {
    return { action: "cancelled", reason: "max_age_exceeded", sends: NONE };
  }
  if (!isWithinRufflyCustomerSendWindow(now)) {
    return {
      action: "deferred",
      reason: "quiet_hours",
      runAfter: nextRufflyCustomerSendWindowOpen(now).toISOString(),
      sends: NONE
    };
  }

  const ownerId = payload.ownerId ? String(payload.ownerId) : "";
  if (!ownerId) return { action: "skipped", reason: "no_owner", sends: NONE };
  const contact = await input.loadContact(ownerId);
  if (!contact) return { action: "skipped", reason: "no_contact", sends: NONE };
  const gate = await input.canSend(contact.id);
  if (!gate.allowed) return { action: "skipped", reason: gate.reason || "not_allowed", sends: NONE };

  const idempotencyKey = reviewRequestIdempotencyKey({
    id: input.job.id,
    idempotency_key: input.job.idempotency_key,
    payload
  });
  const phone = contact.phone || contact.phone_normalized;
  const willSend = Boolean(phone && input.smsConfigured && input.smsSendingEnabled);
  const opaque = newOpaqueToken();
  const signed = willSend
    ? signRufflyToken({
        typ: "review",
        sub: contact.id,
        ttlSeconds: 14 * 24 * 60 * 60,
        meta: { t: opaque.slice(0, 12) }
      })
    : null;
  const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const reservationId = payload.reservationId ? String(payload.reservationId) : null;
  const inserted = await input.insertReviewRequest({
    contact_id: contact.id,
    channel: "sms",
    status: "queued",
    token_hash: hashToken(opaque),
    expires_at: expiresAt,
    gingr_reservation_id: reservationId,
    service_type: payload.serviceType ? String(payload.serviceType) : null,
    idempotency_key: idempotencyKey
  });
  if (!inserted.ok) {
    if (inserted.duplicate) return { action: "duplicate", reason: "review_request_exists", sends: NONE };
    throw new Error(inserted.error || "review request insert failed");
  }

  if (willSend && signed && phone) {
    const link = rufflyReviewPath(signed);
    await input.sendSms({
      to: phone,
      body: `Fitdog: Thanks for visiting! Share feedback anytime: ${link}`,
      idempotencyKey: `ruffly-review:${reservationId || input.job.id}`.slice(0, 64)
    });
    return { action: "completed", sends: 1 };
  }
  return { action: "completed", sends: NONE };
}
