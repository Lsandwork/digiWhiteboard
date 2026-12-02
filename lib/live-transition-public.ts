import { toPublicRawPayload } from "@/lib/board-public-dog";

/**
 * Columns a public board read needs. Migration 120 is not part of this branch.
 *
 * Excludes raw_payload, owner_name, notes, room, flags, and every contact field.
 * Full Gingr bodies stay on gingr_webhook_events.payload.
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
 */
export function sanitizeLiveTransitionRawPayload(raw: unknown) {
  return toPublicRawPayload(raw);
}
