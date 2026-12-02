import type { LiveDog } from "@/lib/types";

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
 * Animal-id fallback still must not revive a hidden row for a different reservation.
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
