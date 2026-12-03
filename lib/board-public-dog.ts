import { createHash } from "node:crypto";
import { photoKeys } from "@/lib/board-utils";
import type { LiveBoardResponse, LiveDog } from "@/lib/types";

type UnknownRecord = Record<string, unknown>;

/**
 * Keys the board clients actually read from raw_payload (checkout prompt detection, prompt timestamps,
 * breed label, photo fallback). Everything else — webhook signature, owner contact details, medical
 * notes, payment fields — never leaves the server.
 *
 * `GET /api/live-board` and `GET /api/board/checkouts` load rows with the service role, which bypasses
 * RLS. The public projection is the response boundary for unsigned, demo, and lobby callers.
 * A signed-in staff session may also receive the operational card fields. Neither projection
 * returns notes, medical flags, contact, payment, or the full Gingr record.
 */
const SCALAR_KEYS = new Set<string>([
  "source",
  "webhook_type",
  "gingr_event_type",
  "event_type",
  "action",
  "board_action",
  "type",
  "status",
  "status_string",
  "board_status",
  "direction",
  "added_to_basket",
  "basket_added",
  "checkout_basket_added",
  "in_checkout_basket",
  "in_basket",
  "added_to_basket_at",
  "basket_added_at",
  "checkout_basket_added_at",
  "checkout_basket_at",
  "basket_event_at",
  "event_timestamp",
  "event_time",
  "created_at",
  "gingr_event_id",
  "checkout_prompt_event_id",
  "event_id",
  "going_home",
  "departure_date",
  "pickup_time",
  "reservation_end",
  "expected_checkout_time",
  "scheduled_checkout_at",
  "boarding_checkout_date",
  "lodging_departure_date",
  "end_date",
  "breed",
  "breed_name",
  "animal_breed",
  "a_breed",
  "pet_breed",
  "dog_breed",
  "demo"
]);

/** Dog name inside the nested `animal` object (breed-label fallback); `name` elsewhere may be a person. */
const ANIMAL_ONLY_KEYS = new Set<string>(["name"]);

/** Presence-only: the board checks that a staff actor exists, never who it was. */
const PRESENCE_ONLY_KEYS = new Set<string>([
  "basket_added_by",
  "basket_added_by_user_id",
  "checkout_basket_added_by",
  "checkout_basket_added_by_user_id"
]);

const PHOTO_KEYS = new Set<string>(photoKeys);
const PHOTO_URL_FIELDS = ["url", "href", "src", "path", "link", "original", "large", "medium", "small"];
const NESTED_KEYS = new Set<string>(["entity_data", "payload", "record", "reservation", "animal"]);
const MAX_DEPTH = 3;

/** Flag keys the board reads. Medical, payment, and contact flags stay on the server. */
const FLAG_KEYS = new Set<string>(["source", "status_string", "checkout_prompted"]);

const DEBUG_SCALAR_KEYS = [
  "endpoint",
  "raw_record_count",
  "checking_in_count",
  "checking_out_count",
  "expired_checkin_count",
  "expired_checkout_count",
  "raw_checking_out_candidates",
  "prompted_checkout_count",
  "scheduled_only_checkout_count",
  "filtered_unprompted_checkout_count",
  "visible_checking_out_count",
  "expired_checking_out_count",
  "supabase_checkout_rows",
  "supabase_prompted_checkout_rows",
  "supabase_filtered_unprompted_checkout_rows",
  "mode",
  "data_source",
  "request_duration_ms",
  "fetch_completed_at",
  "used_cached_gingr",
  "newest_checkout_event_at",
  "gingr_error",
  "raw_checking_in_candidates",
  "webhook_checking_in_rows",
  "expired_checking_in_count",
  "filtered_back_of_house_checking_in_count",
  "visible_checking_in_count",
  "raw_checkout_rows",
  "filtered_unprompted_checkout_rows"
] as const;

/**
 * Contact, payment, and note keys. Matched on the key, including inside an allowlisted container.
 * `status_string` does not match `state`.
 */
const BLOCKED_KEY =
  /(email|e-mail|phone|mobile|cell|address|street|postal|zip|payment|stripe|card|balance|cvv|ssn|billing|invoice|medical|medicine|allerg|vaccine|emergency|notes?$|note_)/i;

const EMAIL_VALUE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_VALUE = /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b|\b\d{3}[-.\s]\d{4}\b/;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isBlockedKey(key: string) {
  return BLOCKED_KEY.test(key);
}

function looksLikeContact(value: string) {
  return EMAIL_VALUE.test(value) || PHONE_VALUE.test(value);
}

export function toPublicBoardError(message: string) {
  return looksLikeContact(message) ? "Unable to load live board." : message;
}

/** Notice text a public screen may show. Emails and phone numbers are removed. */
export function toPublicNoticeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const stripped = value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "")
    .replace(/\b\d{3}[-.\s]\d{4}\b/g, "")
    .replace(/\b(?:visa|mastercard|amex|discover)[-\s]?\d{4}\b/gi, "")
    .replace(/\bcus_[A-Za-z0-9]+\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!stripped || looksLikeContact(stripped)) return null;
  return stripped;
}

function displayOwnerName(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || looksLikeContact(trimmed)) return null;
  return trimmed;
}

function allowlistFlags(flags: LiveDog["flags"] | null | undefined): LiveDog["flags"] {
  if (!flags || typeof flags !== "object") return {};
  const out: LiveDog["flags"] = {};
  for (const [key, value] of Object.entries(flags)) {
    if (!FLAG_KEYS.has(key) || isBlockedKey(key)) continue;
    if (value === null || typeof value === "boolean" || typeof value === "number") {
      out[key] = value;
      continue;
    }
    if (typeof value === "string" && !looksLikeContact(value)) out[key] = value;
  }
  return out;
}

function isScalar(value: unknown) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function pickPhoto(value: unknown): unknown {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return undefined;
  const picked: UnknownRecord = {};
  for (const field of PHOTO_URL_FIELDS) {
    if (typeof value[field] === "string") picked[field] = value[field];
  }
  return Object.keys(picked).length ? picked : undefined;
}

function sanitizeRecord(record: UnknownRecord, depth: number, container: string | null): UnknownRecord {
  const out: UnknownRecord = {};
  for (const [key, value] of Object.entries(record)) {
    if (isBlockedKey(key)) continue;
    if (
      (SCALAR_KEYS.has(key) || FLAG_KEYS.has(key) || (container === "animal" && ANIMAL_ONLY_KEYS.has(key))) &&
      isScalar(value)
    ) {
      if (typeof value === "string" && looksLikeContact(value)) continue;
      out[key] = value;
    } else if (PRESENCE_ONLY_KEYS.has(key)) {
      if (value != null && String(value).trim() !== "") out[key] = true;
    } else if (PHOTO_KEYS.has(key)) {
      const photo = pickPhoto(value);
      if (photo !== undefined) out[key] = photo;
    } else if (NESTED_KEYS.has(key) && isRecord(value) && depth < MAX_DEPTH) {
      out[key] = sanitizeRecord(value, depth + 1, key);
    }
  }
  return out;
}

export function toPublicRawPayload(raw: unknown): UnknownRecord | null {
  if (!isRecord(raw)) return null;
  return sanitizeRecord(raw, 0, null);
}

function copyScalar(value: unknown): string | number | boolean | null | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value !== "string" || looksLikeContact(value)) return undefined;
  return value;
}

function allowlistDebug(
  debug: LiveBoardResponse["debug"],
  audience: "public" | "staff"
): LiveBoardResponse["debug"] | undefined {
  if (!debug) return undefined;
  const out: NonNullable<LiveBoardResponse["debug"]> = { mode: debug.mode };
  const record = debug as UnknownRecord;
  for (const key of DEBUG_SCALAR_KEYS) {
    const value = copyScalar(record[key]);
    if (value !== undefined) (out as UnknownRecord)[key] = value;
  }
  if (Array.isArray(debug.recommended_env)) {
    out.recommended_env = debug.recommended_env.filter((item) => typeof item === "string" && !looksLikeContact(item));
  }
  if (Array.isArray(debug.missing_env)) {
    out.missing_env = debug.missing_env.filter((item) => typeof item === "string" && !looksLikeContact(item));
  }
  if (isRecord(debug.env)) {
    const env: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(debug.env)) {
      if (!isBlockedKey(key) && typeof value === "boolean") env[key] = value;
    }
    out.env = env;
  }
  if (isRecord(debug.gingr_sync)) {
    const sync: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(debug.gingr_sync)) {
      if (isBlockedKey(key)) continue;
      const scalar = copyScalar(value);
      if (scalar !== undefined) sync[key] = scalar;
    }
    out.gingr_sync = sync;
  }
  if (audience === "staff" && Array.isArray(debug.filtered_checkout_reasons)) {
    out.filtered_checkout_reasons = debug.filtered_checkout_reasons.slice(0, 8).map((item) => ({
      reservation_id: typeof item.reservation_id === "string" ? item.reservation_id : null,
      animal_id: typeof item.animal_id === "string" ? item.animal_id : null,
      reason: typeof item.reason === "string" && !looksLikeContact(item.reason) ? item.reason : null
    }));
  }
  return out;
}

const PUBLIC_DOG_KEYS = [
  "animal_name",
  "photo_url",
  "reservation_type",
  "current_status",
  "display_status",
  "status_started_at",
  "display_until",
  "updated_at"
] as const;

/** Staff card still paints the owner display name, room, and the checkout instruction. */
const STAFF_DOG_KEYS = [
  ...PUBLIC_DOG_KEYS,
  "id",
  "gingr_reservation_id",
  "gingr_animal_id",
  "room",
  "hidden",
  "completed_at",
  "last_seen_from_gingr_at"
] as const;

export const STAFF_CHECKOUT_INSTRUCTION = "Put in checkout box";

function copyDogFields(dog: LiveDog, keys: readonly string[]) {
  const source = dog as unknown as UnknownRecord;
  const projected: UnknownRecord = {};
  for (const key of keys) {
    if (key in source) projected[key] = source[key];
  }
  return projected;
}

/** Stable card key that does not reveal the database id or a Gingr id. */
export function toDisplayDogId(parts: Array<string | null | undefined>) {
  const material = parts
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join("|");
  return `d_${createHash("sha256").update(`ruffops-display-dog:${material || "dog"}`).digest("hex").slice(0, 24)}`;
}

/**
 * Lobby and unsigned callers. Dog name, photo, reservation type, status, and
 * announcement timing, plus an opaque display id. No owner name, room, notes,
 * flags, Gingr ids, or raw payload.
 */
export function toPublicBoardDog<T extends LiveDog>(dog: T): T {
  const projected = copyDogFields(dog, PUBLIC_DOG_KEYS);
  projected.id = toDisplayDogId([dog.id, dog.gingr_reservation_id, dog.gingr_animal_id, dog.animal_name]);
  return projected as T;
}

export function toPublicBoardDogs<T extends LiveDog>(dogs: T[]): T[] {
  return dogs.map(toPublicBoardDog);
}

/**
 * Signed-in staff. Keeps the checkout instruction and the owner display name.
 * Notes, medical flags, contact, payment, and the raw Gingr record stay off.
 */
export function toStaffBoardDog<T extends LiveDog>(dog: T): T {
  const source = dog as unknown as UnknownRecord;
  const projected = copyDogFields(dog, STAFF_DOG_KEYS);
  projected.owner_name = displayOwnerName(typeof source.owner_name === "string" ? source.owner_name : null);
  projected.notes = null;
  projected.flags = allowlistFlags(dog.flags);
  projected.raw_payload = toPublicRawPayload(dog.raw_payload);
  projected.checkout_instruction =
    dog.display_status === "checking_out" ? STAFF_CHECKOUT_INSTRUCTION : null;
  return projected as T;
}

export function toStaffBoardDogs<T extends LiveDog>(dogs: T[]): T[] {
  return dogs.map(toStaffBoardDog);
}

export function projectLiveBoardResponse(
  response: LiveBoardResponse,
  audience: "public" | "staff"
): LiveBoardResponse {
  const project = audience === "staff" ? toStaffBoardDogs : toPublicBoardDogs;
  return {
    checking_in: project(response.checking_in),
    checking_out: project(response.checking_out),
    counts: response.counts,
    last_updated: response.last_updated,
    ...(response.error ? { error: toPublicBoardError(response.error) } : {}),
    ...(typeof response.basket_filtered === "boolean" ? { basket_filtered: response.basket_filtered } : {}),
    ...(typeof response.stale === "boolean" ? { stale: response.stale } : {}),
    ...(audience === "staff" && response.debug ? { debug: allowlistDebug(response.debug, audience) } : {})
  };
}

/** Unsigned, demo, and lobby callers. */
export function toPublicLiveBoardResponse(response: LiveBoardResponse): LiveBoardResponse {
  return projectLiveBoardResponse(response, "public");
}
