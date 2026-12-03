import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeBoardDog } from "../lib/board-dog";
import { liveBoardAudienceFromSession } from "../lib/board-audience";
import { projectLiveBoardResponse, STAFF_CHECKOUT_INSTRUCTION, toPublicBoardError } from "../lib/board-public-dog";
import { sanitizeLiveTransitionRawPayload } from "../lib/live-transition-public";
import { isPromptedCheckoutDog } from "../lib/checkout-prompt";
import type { LiveBoardResponse, LiveDog } from "../lib/types";

const SECRET_MARKERS = [
  "owner@example.com",
  "555-0100",
  "555-0199",
  "123 Main St",
  "Takes medication twice daily",
  "feed twice",
  "cus_secret_035",
  "visa-4242",
  "staff-user-42",
  "sig-abc123",
  "chicken allergy",
  "current_balance"
];

const publicAudiences = ["unauthenticated", "public_display", "demo", "missing_role"] as const;

function source(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), "utf8");
}

const gingrRecord = {
  id: "res-gingr",
  animal_id: "animal-gingr",
  a_first: "Atlas",
  owner_name: "Victoria",
  type: "Daycare",
  check_in_stamp: "2026-07-01T12:00:00.000Z",
  status_string: "Checked In",
  run_name: "Front Desk",
  event_time: "2026-07-01T12:00:00.000Z",
  image_url: "https://cdn.gingrapp.com/a/atlas.jpg",
  notes: "Takes medication twice daily",
  feeding_notes: "feed twice",
  owner_email: "owner@example.com",
  owner_phone: "555-0100",
  owner_address: "123 Main St",
  current_balance: "42.00",
  default_payment_method: "visa-4242",
  stripe_customer_id: "cus_secret_035",
  allergies: "chicken allergy",
  added_to_basket: true,
  checkout_basket_added_at: "2026-07-01T11:59:59.000Z",
  basket_added_by: "staff-user-42"
};

function gingrLiveDog(record: Record<string, unknown>, direction: "checking_in" | "checking_out"): LiveDog {
  const normalized = normalizeBoardDog({
    record,
    direction,
    reservation_id: record.id as string,
    animal_id: record.animal_id as string,
    event_timestamp: record.event_time as string
  });
  return {
    id: `gingr-${direction}-${normalized.gingr_reservation_id}`,
    gingr_reservation_id: normalized.gingr_reservation_id,
    gingr_animal_id: normalized.gingr_animal_id,
    animal_name: normalized.animal_name,
    owner_name: normalized.owner_name,
    photo_url: normalized.photo_url,
    reservation_type: normalized.reservation_type,
    current_status: direction,
    display_status: direction,
    room: normalized.room,
    notes: normalized.notes,
    flags: normalized.flags,
    status_started_at: normalized.status_started_at,
    completed_at: null,
    display_until: "2026-07-01T12:10:00.000Z",
    last_seen_from_gingr_at: "2026-07-01T12:00:00.000Z",
    raw_payload: { source: "gingr_back_of_house", record },
    hidden: false,
    updated_at: "2026-07-01T12:00:00.000Z"
  };
}

const mapped = [
  gingrLiveDog(gingrRecord, "checking_in"),
  gingrLiveDog({ ...gingrRecord, id: "res-out", status_string: "Checking Out" }, "checking_out")
];

assert.ok(mapped.some((dog) => dog.notes === "Takes medication twice daily"), "Gingr normalize still carries notes before the response allowlist");
assert.ok(
  JSON.stringify(mapped).includes("owner@example.com"),
  "Gingr raw record is still attached before the response allowlist"
);

const serviceRoleRow = {
  id: "dog-row",
  gingr_reservation_id: "res-1",
  gingr_animal_id: "animal-1",
  animal_name: "Atlas",
  owner_name: "Victoria",
  owner_email: "owner@example.com",
  owner_phone: "555-0100",
  owner_address: "123 Main St",
  photo_url: "https://cdn.gingrapp.com/a/atlas.jpg",
  reservation_type: "Daycare",
  current_status: "checking_out",
  display_status: "checking_out",
  room: "Front Desk",
  notes: "Takes medication twice daily",
  default_payment_method: "visa-4242",
  stripe_customer_id: "cus_secret_035",
  current_balance: "42.00",
  flags: {
    status_string: "Checking Out",
    source: "checking_out",
    checkout_prompted: true,
    meds: true,
    allergies: "chicken allergy",
    default_payment_method: "visa-4242",
    owner_phone: "555-0100"
  },
  status_started_at: "2026-07-01T12:00:00.000Z",
  completed_at: null,
  display_until: "2026-07-01T12:10:00.000Z",
  last_seen_from_gingr_at: "2026-07-01T12:00:00.000Z",
  hidden: false,
  updated_at: "2026-07-01T12:00:00.000Z",
  raw_payload: {
    source: "gingr_webhook",
    webhook_type: "checkout_basket_added",
    signature: "sig-abc123",
    basket_added_by: "staff-user-42",
    gingr_event_id: "evt-9",
    event_timestamp: "2026-07-01T11:59:58.000Z",
    entity_data: {
      added_to_basket: true,
      checkout_basket_added_at: "2026-07-01T11:59:59.000Z",
      owner_email: "owner@example.com",
      owner_phone: "555-0100",
      owner_address: "123 Main St",
      notes: "Takes medication twice daily",
      feeding_notes: "feed twice",
      current_balance: "42.00",
      default_payment_method: "visa-4242",
      stripe_customer_id: "cus_secret_035",
      allergies: "chicken allergy",
      animal: { name: "Atlas", breed: "Labrador", email: "owner@example.com" }
    },
    record: gingrRecord
  }
} as LiveDog & Record<string, unknown>;

const contactAsName = {
  ...serviceRoleRow,
  id: "dog-contact-name",
  animal_name: "Beau",
  owner_name: "owner@example.com",
  notes: "Call 555-0199 about the card on file"
} as LiveDog;

const built = {
  checking_in: mapped.filter((dog) => dog.display_status === "checking_in"),
  checking_out: [serviceRoleRow, contactAsName, ...mapped.filter((dog) => dog.display_status === "checking_out")],
  counts: { checking_in: 1, checking_out: 3, total: 4 },
  last_updated: "2026-07-01T12:00:00.000Z",
  basket_filtered: true,
  raw_gingr: gingrRecord,
  payment: { brand: "visa-4242", stripe_customer_id: "cus_secret_035" },
  debug: {
    endpoint: "/api/live-board",
    mode: "gingr_live" as const,
    data_source: "gingr_back_of_house",
    request_duration_ms: 12,
    used_cached_gingr: false,
    newest_checkout_event_at: "2026-07-01T12:00:00.000Z",
    gingr_error: "Gingr rejected owner@example.com",
    env: { GINGR_API_KEY: true, owner_email: true },
    recommended_env: ["GINGR_API_KEY"],
    gingr_sync: {
      synced: true,
      checking_out: 1,
      owner_email: "owner@example.com",
      record: gingrRecord
    },
    filtered_checkout_reasons: [{ reservation_id: "res-1", animal_id: "animal-1", reason: "prompted checkout" }]
  }
} as LiveBoardResponse & Record<string, unknown>;

assert.equal(liveBoardAudienceFromSession(null), "public");
assert.equal(liveBoardAudienceFromSession({ role: "daycare", isDemo: true, email: "guest@demo.com" }), "public");
assert.equal(liveBoardAudienceFromSession({ role: "daycare", email: "guest@demo.com" }), "public");
assert.equal(liveBoardAudienceFromSession({ role: "   ", email: "handler@fitdog.com" }), "public");
assert.equal(liveBoardAudienceFromSession({ role: "daycare", email: "handler@fitdog.com" }), "staff");

const publicResponse = projectLiveBoardResponse(built, "public");
const staff = projectLiveBoardResponse(built, "staff");
const projectedByAudience = {
  unauthenticated: publicResponse,
  public_display: publicResponse,
  demo: publicResponse,
  missing_role: publicResponse,
  staff
} as const;

assert.notDeepEqual(publicResponse, staff, "staff receive the operational card that public callers do not");
for (const audience of publicAudiences) {
  assert.deepEqual(projectedByAudience[audience], publicResponse, `${audience} stays on the public projection`);
}

for (const [audience, body] of Object.entries(projectedByAudience)) {
  const serialized = JSON.stringify(body);
  for (const marker of SECRET_MARKERS) {
    assert.ok(!serialized.includes(marker), `${audience} response must not include ${marker}`);
  }
  assert.ok(!serialized.includes("\"signature\""), `${audience} response must not include the webhook signature`);
  assert.ok(!serialized.includes("raw_gingr"), `${audience} response must not include the raw Gingr envelope`);
  assert.ok(!serialized.includes("stripe_customer_id"), `${audience} response must not include a payment key`);
  assert.ok(!serialized.includes("\"meds\""), `${audience} response must not include medical flags`);
}

const publicJson = JSON.stringify(publicResponse);
assert.ok(!publicJson.includes("Victoria"), "public response omits the owner name");
assert.ok(!publicJson.includes("raw_payload"), "public response omits the Gingr payload");
assert.ok(!publicJson.includes("checkout_instruction"), "checkout instructions stay off the public response");
assert.ok(!publicJson.includes("Front Desk"), "room stays off the public response");
assert.ok(!publicJson.includes("dog-row"), "public response omits row ids");
assert.ok(!publicJson.includes("res-1"), "public response omits reservation ids");
assert.ok(!publicJson.includes("animal-1"), "public response omits animal ids");
const publicDog = publicResponse.checking_out.find((dog) => dog.animal_name === "Atlas");
assert.ok(publicDog);
assert.equal(publicDog.reservation_type, "Daycare");
assert.equal(publicDog.display_status, "checking_out");
assert.equal(publicDog.photo_url, "https://cdn.gingrapp.com/a/atlas.jpg");
assert.equal(publicDog.status_started_at, "2026-07-01T12:00:00.000Z");
assert.equal(publicDog.display_until, "2026-07-01T12:10:00.000Z");
assert.equal(publicDog.updated_at, "2026-07-01T12:00:00.000Z");
assert.ok(publicDog.id.startsWith("d_"), "public dogs use an opaque display id");
assert.notEqual(publicDog.id, "dog-row");
assert.equal("debug" in publicResponse, false, "anonymous debugBoard is ignored");
assert.ok(staff.debug, "signed-in staff can still receive allowlisted debug");

const staffDog = staff.checking_out.find((dog) => dog.id === "dog-row");
assert.ok(staffDog, "staff still receive the operational checkout card");
assert.equal(staffDog.animal_name, "Atlas");
assert.equal(staffDog.owner_name, "Victoria");
assert.equal(staffDog.room, "Front Desk");
assert.equal(staffDog.reservation_type, "Daycare");
assert.equal(staffDog.photo_url, "https://cdn.gingrapp.com/a/atlas.jpg");
assert.equal(staffDog.display_status, "checking_out");
assert.equal(staffDog.status_started_at, "2026-07-01T12:00:00.000Z");
assert.equal(staffDog.display_until, "2026-07-01T12:10:00.000Z");
assert.equal(staffDog.notes, null);
assert.equal(staffDog.flags.status_string, "Checking Out");
assert.equal(staffDog.flags.checkout_prompted, true);
assert.equal(staffDog.flags.meds, undefined);
assert.equal(staffDog.raw_payload?.source, "gingr_webhook");
assert.equal((staffDog.raw_payload as { basket_added_by?: unknown }).basket_added_by, true);
assert.equal(
  ((staffDog.raw_payload as { entity_data?: { animal?: { breed?: string } } }).entity_data?.animal?.breed),
  "Labrador"
);
assert.equal(isPromptedCheckoutDog(staffDog), true, "checkout prompt still resolves from the allowlisted payload");
assert.equal(
  (staffDog as LiveDog & { checkout_instruction?: string | null }).checkout_instruction,
  STAFF_CHECKOUT_INSTRUCTION
);

const contactDog = staff.checking_out.find((dog) => dog.id === "dog-contact-name");
assert.equal(contactDog?.animal_name, "Beau");
assert.equal(contactDog?.owner_name, null, "an email stored as the owner name is not a display name");
assert.equal(contactDog?.notes, null);

const gingrDog = staff.checking_in[0];
assert.equal(gingrDog.animal_name, "Atlas");
assert.equal(gingrDog.owner_name, "Victoria");
assert.equal(gingrDog.room, "Front Desk");
assert.equal(gingrDog.notes, null);
assert.equal(gingrDog.raw_payload?.source, "gingr_back_of_house");
assert.equal(gingrDog.photo_url, "https://cdn.gingrapp.com/a/atlas.jpg");

assert.equal(staff.counts.total, 4);
assert.equal(staff.basket_filtered, true);
assert.equal(staff.debug?.data_source, "gingr_back_of_house");
assert.equal(staff.debug?.request_duration_ms, 12);
assert.equal(staff.debug?.newest_checkout_event_at, "2026-07-01T12:00:00.000Z");
assert.equal(staff.debug?.gingr_sync?.synced, true);
assert.equal(staff.debug?.gingr_error, undefined);
assert.equal(staff.debug?.env?.GINGR_API_KEY, true);
assert.equal((staff.debug?.env as { owner_email?: boolean } | undefined)?.owner_email, undefined);
assert.equal("raw_gingr" in staff, false);
assert.equal("payment" in staff, false);
assert.ok(JSON.stringify(serviceRoleRow).includes("cus_secret_035"), "input row is not mutated");

const stored = sanitizeLiveTransitionRawPayload(serviceRoleRow.raw_payload);
assert.ok(stored);
assert.equal(stored.source, "gingr_webhook");
assert.equal("signature" in stored, false);
assert.ok(!JSON.stringify(stored).includes("owner@example.com"));
assert.ok(!JSON.stringify(stored).includes("cus_secret_035"));

const liveBoard = source("app/api/live-board/route.ts");
const checkouts = source("app/api/board/checkouts/route.ts");
const projector = source("lib/board-public-dog.ts");
const webhook = source("app/api/gingr/webhook/route.ts");
assert.match(liveBoard, /getServiceSupabase/);
assert.match(liveBoard, /projectLiveBoardResponse\(response, audience\)/);
assert.match(liveBoard, /projectLiveBoardResponse\(\{ \.\.\.lastGood, stale: true, error: message \}, audience\)/);
assert.match(liveBoard, /setTtlCache\(LIVE_BOARD_LAST_GOOD_KEY, built, 120_000\)/);
assert.match(liveBoard, /toPublicBoardError\(message\)/);
assert.match(liveBoard, /getAdminSessionFromRequest/);
assert.doesNotMatch(liveBoard, /toPublicLiveBoardResponse\(built\)/);
assert.equal(toPublicBoardError("Gingr rejected owner@example.com"), "Unable to load live board.");
assert.equal(toPublicBoardError("Unable to load live board."), "Unable to load live board.");
assert.doesNotMatch(liveBoard, /NextResponse\.json\(\s*(response|built|lastGood)\s*[,)]/);
assert.match(checkouts, /projectLiveBoardResponse\(full, audience\)/);
assert.match(checkouts, /setTtlCache\(LAST_GOOD_KEY, full, 120_000\)/);
assert.match(checkouts, /projectLiveBoardResponse\(\{ \.\.\.lastGood, stale: true, error: message \}, audience\)/);
assert.match(webhook, /sanitizeLiveTransitionRawPayload\(\{ \.\.\.payload, \.\.\.extra \}\)/);
assert.match(liveBoard, /audience === "staff" && searchParams\.get\("debugBoard"\) === "1"/);
assert.match(checkouts, /toPublicBoardError\(/);
assert.match(checkouts, /audience === "staff" && searchParams\.get\("debugBoard"\) === "1"/);
const whiteboard = source("app/api/whiteboard/state/route.ts");
assert.match(whiteboard, /getAdminSessionFromRequest/);
assert.match(
  whiteboard,
  /projectWhiteboardStateResponseForRequest\(\s*state,\s*audience,\s*(?:await\s+)?canRevealFighterRotationNotice\(request\)\s*\)/
);
assert.match(
  whiteboard,
  /projectWhiteboardStateResponseForRequest\(\s*lastGood,\s*audience,\s*(?:await\s+)?canRevealFighterRotationNotice\(request\)\s*\)/
);
assert.match(source("lib/whiteboard/public-state.ts"), /projectWhiteboardStateResponse\(state, audience\)/);
assert.match(whiteboard, /toPublicBoardError\(/);
assert.match(whiteboard, /audience === "staff" && url\.searchParams\.get\("debugBoard"\) === "1"/);
assert.doesNotMatch(whiteboard, /\.\.\.lastGood/);
assert.doesNotMatch(projector, /return\s*\{\s*\.\.\.dog/);
assert.match(projector, /PUBLIC_DOG_KEYS/);
assert.match(projector, /notes\s*=\s*null/);

console.log("staff live-board allowlist tests passed");
