import { toPublicRawPayload } from "@/lib/board-public-dog";

/**
 * Columns anon and authenticated may read on public.live_transition_dogs.
 * Kept in sync with supabase/migrations/120_live_transition_dogs_public_read.sql
 * by scripts/test-live-transition-privacy.ts.
 *
 * Excludes raw_payload, owner_name, notes, room, flags, and every contact field.
 * Those values stay available to service_role. Full Gingr bodies stay on
 * gingr_webhook_events.payload.
 */
export const LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS = [
  "id",
  "gingr_reservation_id",
  "gingr_animal_id",
  "animal_name",
  "photo_url",
  "reservation_type",
  "current_status",
  "display_status",
  "status_started_at",
  "completed_at",
  "display_until",
  "hidden",
  "updated_at"
] as const;

/**
 * Shape to store in live_transition_dogs.raw_payload.
 * Same allowlist as the HTTP board projection in lib/board-public-dog.ts.
 *
 * Call site (not edited in this change — PR #394 owns that file):
 * app/api/gingr/webhook/route.ts, boardRawPayload (the only writer of this
 * column). It is assigned on the checking_in/checking_out insert and update,
 * the passive animal_created/animal_edited update, and the completion update.
 * Replace the return of boardRawPayload with:
 *
 *   return sanitizeLiveTransitionRawPayload({ ...payload, ...extra });
 *
 * lib/gingr-webhook-reconcile.ts on that branch writes live_transition_dogs
 * from normalizeDog and does not set raw_payload.
 */
export function sanitizeLiveTransitionRawPayload(raw: unknown) {
  return toPublicRawPayload(raw);
}
