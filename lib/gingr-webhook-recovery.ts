import { resolveActiveCheckinDisplayUntil, shouldExpireCheckinDog } from "@/lib/checkin-display";
import { resolveActiveCheckoutDisplayUntil, shouldExpireCheckoutDog } from "@/lib/checkout-display";
import { isContinuingSameTransition } from "@/lib/transition-cleanup";
import type { DisplayStatus, LiveDog } from "@/lib/types";

/**
 * Gingr sends these without a signature. They do not change the live board.
 * Rejecting them with 403 leaves the audit row unprocessed and makes Gingr retry.
 */
export const UNSIGNED_NOISE_WEBHOOK_TYPES = new Set([
  "reservation_accepted",
  "reservation_confirmed",
  "reservation_cancelled",
  "reservation_form_edited",
  "reservation_form_created",
  "reservation_waitlisted",
  "email_sent",
  "sms_sent",
  "notification_sent"
]);

export function isUnsignedNoiseWebhook(webhookType: string) {
  return UNSIGNED_NOISE_WEBHOOK_TYPES.has(webhookType.trim().toLowerCase());
}

export function webhookErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Webhook processing failed.";
}

export function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505");
}

type ReuseCandidate = Pick<LiveDog, "hidden" | "display_status" | "gingr_reservation_id">;

/**
 * A hidden row with the same reservation id must be updated, not inserted.
 * `gingr_reservation_id` is unique, so a fresh insert fails and Gingr retries.
 * Reuse may change non-display columns. It must not clear `hidden` or a
 * `removed` display status. Animal-id fallback still must not revive a hidden
 * row for a different reservation.
 */
export function chooseReusableTransitionDog<T extends ReuseCandidate>(
  existing: T | null | undefined,
  reservationId: string | null
): T | null {
  if (!existing) return null;
  const sameReservation = Boolean(reservationId && existing.gingr_reservation_id === reservationId);
  if (sameReservation) return existing;
  if (existing.hidden || existing.display_status === "removed") return null;
  if (existing.gingr_reservation_id == null || !reservationId) return existing;
  return null;
}

type FastPathExisting = {
  hidden: boolean;
  display_status: DisplayStatus;
  display_until: string | null;
  status_started_at: string | null;
  completed_at: string | null;
  current_status: string;
};

function keepsManualHide(existing: FastPathExisting | null | undefined) {
  return Boolean(existing && (existing.hidden || existing.display_status === "removed"));
}

function windowAlreadyExpired(
  existing: FastPathExisting | null | undefined,
  boardWebhookType: "checking_in" | "checking_out",
  now: Date
) {
  if (!existing) return false;
  const dog = existing as LiveDog;
  return boardWebhookType === "checking_out" ? shouldExpireCheckoutDog(dog, now) : shouldExpireCheckinDog(dog, now);
}

/**
 * Build the fast-path write. A hidden or removed row keeps those columns.
 * An already-expired check-in or check-out does not get a new display window.
 */
export function withFastPathDisplay<T extends Record<string, unknown>>(
  dogFields: T,
  existing: FastPathExisting | null | undefined,
  boardWebhookType: "checking_in" | "checking_out",
  now: Date
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...dogFields };
  if (keepsManualHide(existing) || windowAlreadyExpired(existing, boardWebhookType, now)) {
    delete base.hidden;
    delete base.display_until;
    delete base.status_started_at;
    delete base.completed_at;
    delete base.display_status;
    return base;
  }

  const continuing = isContinuingSameTransition(existing, boardWebhookType);
  const statusStartedAt = continuing && existing?.status_started_at ? existing.status_started_at : now.toISOString();
  const existingUntil = continuing ? existing?.display_until : null;
  return {
    ...base,
    current_status: boardWebhookType,
    display_status: boardWebhookType,
    hidden: false,
    status_started_at: statusStartedAt,
    completed_at: continuing ? existing?.completed_at ?? null : null,
    display_until:
      boardWebhookType === "checking_out"
        ? resolveActiveCheckoutDisplayUntil(statusStartedAt, existingUntil, now)
        : resolveActiveCheckinDisplayUntil(statusStartedAt, existingUntil, now)
  };
}
