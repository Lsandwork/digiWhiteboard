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
/**
 * What the lobby featured card and the staff DogStatusCard paint.
 * Identifiers and bookkeeping columns the cards do not show are omitted,
 * including gingr_animal_id. The avatar uses that id to build a photo URL,
 * but it is not painted. The Worker HTTP boards still receive it through
 * service_role.
 */
export const LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS = [
  "animal_name",
  "photo_url",
  "reservation_type",
  "status_started_at",
  "display_until",
  "updated_at"
] as const;

/**
 * Shape to store in live_transition_dogs.raw_payload.
 * Same allowlist as the HTTP board projection in lib/board-public-dog.ts.
 *
 * Writers call sanitizeLiveTransitionRawPayload before storing:
 * app/api/gingr/webhook/route.ts and lib/gingr-board-sync.ts.
 * The stored object keeps source and the board's prompt fields.
 * It does not keep the full Gingr record.
 */
export function sanitizeLiveTransitionRawPayload(raw: unknown) {
  return toPublicRawPayload(raw);
}
