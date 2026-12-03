import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chooseReusableTransitionDog, isUniqueViolation, withFastPathDisplay } from "../lib/gingr-checkout-reuse";
import { LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS, sanitizeLiveTransitionRawPayload } from "../lib/live-transition-public";

const root = process.cwd();
const migration = readFileSync(resolve(root, "supabase/migrations/120_live_transition_dogs_public_read.sql"), "utf8");
const rollback = readFileSync(resolve(root, "supabase/rollbacks/120_live_transition_dogs_public_read.down.sql"), "utf8");

const CONTACT_KEYS = [
  "email",
  "cell_phone",
  "home_phone",
  "phone",
  "emergency_contact_phone",
  "emergency_contact_name",
  "address_1",
  "address_2",
  "address",
  "city",
  "state",
  "zip",
  "vet_id",
  "vet_name",
  "vet_phone",
  "current_balance",
  "default_payment_method",
  "stripe_customer_id",
  "allergies",
  "medicines",
  "feeding_notes",
  "grooming_notes",
  "a_notes",
  "o_notes",
  "r_notes",
  "o_first",
  "o_last",
  "owner_email",
  "owner_phone"
];

const NOT_RENDERED = [
  "id",
  "gingr_reservation_id",
  "gingr_animal_id",
  "current_status",
  "display_status",
  "completed_at",
  "hidden"
];

const FORBIDDEN_COLUMNS = ["raw_payload", "owner_name", "notes", "room", "flags", ...NOT_RENDERED, ...CONTACT_KEYS];

function grantColumns(sql: string) {
  const match = sql.match(/grant select \(\s*([^)]+?)\s*\) on table public\.live_transition_dogs to anon, authenticated/i);
  assert.ok(match, "migration must grant select on an explicit column list to anon and authenticated");
  return match[1]
    .split(",")
    .map((column) => column.trim())
    .filter(Boolean);
}

const granted = grantColumns(migration);
assert.deepEqual(granted, [...LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS]);

for (const column of FORBIDDEN_COLUMNS) {
  assert.equal(granted.includes(column), false, `public column list must exclude ${column}`);
}

assert.match(migration, /revoke all privileges on table public\.live_transition_dogs from anon, authenticated/i);
assert.match(migration, /alter publication supabase_realtime drop table public\.live_transition_dogs/i);
assert.doesNotMatch(migration, /add table public\.live_transition_dogs/i);
assert.doesNotMatch(migration, /revoke all privileges on table public\.(?!live_transition_dogs)/i);
assert.doesNotMatch(migration, /from service_role/i);
assert.doesNotMatch(migration, /update public\.live_transition_dogs/i);
assert.doesNotMatch(migration, /disable signup|disable sign-up|auth\.users/i);

assert.match(rollback, /revoke all privileges on table public\.live_transition_dogs from anon, authenticated/i);
assert.match(rollback, /alter publication supabase_realtime drop table public\.live_transition_dogs/i);
assert.doesNotMatch(rollback, /grant select, insert, update, delete, truncate, references, trigger/i);
assert.doesNotMatch(rollback, /add table public\.live_transition_dogs/i);
assert.doesNotMatch(rollback, /to anon, authenticated/i);
assert.match(rollback, /raw_payload/);

const input = {
  source: "gingr_webhook",
  webhook_type: "checking_out",
  signature: "sig-marker",
  breed: "Labrador",
  entity_data: {
    email: "pii-email-marker",
    cell_phone: "pii-cell-marker",
    home_phone: "pii-home-marker",
    emergency_contact_name: "pii-emergency-name-marker",
    emergency_contact_phone: "pii-emergency-phone-marker",
    address_1: "pii-address-marker",
    address_2: "pii-address-2-marker",
    city: "pii-city-marker",
    state: "pii-state-marker",
    zip: "pii-zip-marker",
    vet_name: "pii-vet-marker",
    vet_phone: "pii-vet-phone-marker",
    current_balance: "pii-balance-marker",
    default_payment_method: "pii-payment-marker",
    stripe_customer_id: "pii-stripe-marker",
    allergies: "pii-allergy-marker",
    medicines: "pii-medicine-marker",
    feeding_notes: "pii-feeding-marker",
    o_first: "pii-first-marker",
    o_last: "pii-last-marker",
    o_notes: "pii-owner-notes-marker",
    owner_name: "pii-owner-marker",
    notes: "pii-notes-marker",
    animal: { name: "Atlas", breed: "Labrador", owner: { email: "pii-email-marker" } }
  }
};

const sanitized = sanitizeLiveTransitionRawPayload(input);
const serialized = JSON.stringify(sanitized);
assert.equal(serialized.includes("pii-"), false, "ingest sanitizer must drop contact markers");
assert.equal(serialized.includes("sig-marker"), false, "ingest sanitizer must drop the webhook signature");
assert.equal((sanitized as { source?: string }).source, "gingr_webhook");
assert.equal((sanitized as { webhook_type?: string }).webhook_type, "checking_out");
assert.equal(
  (sanitized as { entity_data?: { animal?: { breed?: string } } }).entity_data?.animal?.breed,
  "Labrador"
);
assert.equal(JSON.stringify(input).includes("pii-email-marker"), true, "input payload is not mutated");
assert.equal(sanitizeLiveTransitionRawPayload(null), null);
assert.equal(sanitizeLiveTransitionRawPayload(["not-a-record"]), null);

const boardClient = readFileSync(resolve(root, "components/BoardClient.tsx"), "utf8");
const lobbyBoard = readFileSync(resolve(root, "components/lobby/LobbyCheckoutBoard.tsx"), "utf8");
const castState = readFileSync(resolve(root, "hooks/useWhiteboardCastState.ts"), "utf8");
for (const source of [boardClient, lobbyBoard, castState]) {
  assert.equal(source.includes('table: "live_transition_dogs"'), false);
}

const hidden = {
  hidden: true,
  display_status: "removed" as const,
  display_until: null,
  status_started_at: null,
  completed_at: null,
  current_status: "checking_out",
  gingr_reservation_id: "res-1"
};
assert.equal(chooseReusableTransitionDog(hidden, "res-1"), hidden);
assert.equal(chooseReusableTransitionDog(hidden, "res-2"), null);
const kept = withFastPathDisplay({ animal_name: "Atlas", hidden: false }, hidden, "checking_out", new Date());
assert.equal("hidden" in kept, false);
assert.equal("display_until" in kept, false);
assert.equal(isUniqueViolation({ code: "23505" }), true);
assert.equal(isUniqueViolation({ code: "42501" }), false);

console.log("live transition privacy checks passed");
