import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ANNOUNCEMENT_MAX_MS,
  announcementExpiresAt,
  capNoticeWindow,
  isAnnouncementExpired,
  isPermanentOccupancy
} from "../lib/whiteboard/announcement-expiry";
import {
  getCheckinDisplayUntilAt,
  resolveActiveCheckinDisplayUntil,
  shouldExpireCheckinDog
} from "../lib/checkin-display";
import {
  getCheckoutDisplayUntilAt,
  resolveActiveCheckoutDisplayUntil,
  shouldExpireCheckoutDog
} from "../lib/checkout-display";
import type { LiveDog } from "../lib/types";

const startedAt = "2026-06-30T12:00:00.000Z";

assert.equal(ANNOUNCEMENT_MAX_MS.check_in, 180_000);
assert.equal(ANNOUNCEMENT_MAX_MS.check_out, 180_000);
assert.equal(ANNOUNCEMENT_MAX_MS.dog_rotation, 120_000);
assert.equal(ANNOUNCEMENT_MAX_MS.instructional_check_in, 120_000);

assert.equal(announcementExpiresAt(startedAt, "check_in"), "2026-06-30T12:03:00.000Z");
assert.equal(announcementExpiresAt(startedAt, "check_out"), "2026-06-30T12:03:00.000Z");
assert.equal(announcementExpiresAt(startedAt, "dog_rotation"), "2026-06-30T12:02:00.000Z");
assert.equal(announcementExpiresAt(startedAt, "instructional_check_in"), "2026-06-30T12:02:00.000Z");

const reopenNow = new Date("2026-06-30T12:30:00.000Z");
assert.equal(announcementExpiresAt(startedAt, "check_in"), announcementExpiresAt(startedAt, "check_in"));
assert.equal(isAnnouncementExpired(startedAt, "check_in", new Date("2026-06-30T12:02:59.000Z")), false);
assert.equal(isAnnouncementExpired(startedAt, "check_in", new Date("2026-06-30T12:03:00.000Z")), true);
assert.equal(isAnnouncementExpired(startedAt, "check_in", reopenNow), true);
assert.equal(isAnnouncementExpired(startedAt, "dog_rotation", new Date("2026-06-30T12:02:00.000Z")), true);
assert.equal(
  isAnnouncementExpired(startedAt, "instructional_check_in", new Date("2026-06-30T12:01:59.000Z")),
  false
);

const rotation = capNoticeWindow({
  source: "fighter_rotation",
  title: "FIGHTER / ROTATIONS",
  startedAt,
  expiresAt: "2026-06-30T12:08:00.000Z"
});
assert.equal(rotation?.expiresAt, "2026-06-30T12:02:00.000Z");
assert.equal(rotation?.durationMinutes, 2);
assert.equal(
  capNoticeWindow({
    source: "fighter_rotation",
    title: "FIGHTER / ROTATIONS",
    startedAt,
    expiresAt: "2026-06-30T12:08:00.000Z"
  })?.expiresAt,
  capNoticeWindow({
    source: "fighter_rotation",
    startedAt,
    expiresAt: "2026-06-30T12:30:00.000Z"
  })?.expiresAt
);

const instructional = capNoticeWindow({
  source: "instructional_check_in",
  title: "Instructional check-in",
  startedAt,
  expiresAt: "2026-06-30T12:10:00.000Z"
});
assert.equal(instructional?.kind, "instructional_check_in");
assert.equal(instructional?.expiresAt, "2026-06-30T12:02:00.000Z");
assert.equal(
  capNoticeWindow({ title: "Yard is muddy", startedAt, expiresAt: "2026-06-30T13:00:00.000Z" }),
  null
);

assert.equal(
  isPermanentOccupancy({ currentStatus: "checked_in", displayStatus: "removed" }),
  true
);
assert.equal(
  isPermanentOccupancy({ currentStatus: "checked_in", displayStatus: "checking_in" }),
  false
);
assert.equal(isPermanentOccupancy({ currentStatus: "checking_out", displayStatus: "checking_out" }), false);

function dog(overrides: Partial<LiveDog>): LiveDog {
  return {
    id: "dog-1",
    gingr_reservation_id: "res-1",
    gingr_animal_id: "animal-1",
    animal_name: "Atlas",
    owner_name: "Victoria",
    photo_url: null,
    reservation_type: "Daycare",
    current_status: "checking_in",
    display_status: "checking_in",
    room: null,
    notes: null,
    flags: {},
    status_started_at: startedAt,
    completed_at: null,
    display_until: "2026-06-30T12:10:00.000Z",
    last_seen_from_gingr_at: startedAt,
    hidden: false,
    updated_at: "2026-06-30T12:20:00.000Z",
    ...overrides
  };
}

const checkin = dog({});
const laterSeenAt = Date.parse("2026-06-30T12:20:00.000Z");
assert.equal(getCheckinDisplayUntilAt(checkin, laterSeenAt, reopenNow)?.toISOString(), "2026-06-30T12:03:00.000Z");
assert.equal(shouldExpireCheckinDog(checkin, reopenNow, laterSeenAt), true);
assert.equal(
  resolveActiveCheckinDisplayUntil(startedAt, "2026-06-30T12:10:00.000Z", reopenNow),
  "2026-06-30T12:03:00.000Z"
);

const checkout = dog({ current_status: "checking_out", display_status: "checking_out" });
assert.equal(getCheckoutDisplayUntilAt(checkout, laterSeenAt, reopenNow)?.toISOString(), "2026-06-30T12:03:00.000Z");
assert.equal(shouldExpireCheckoutDog(checkout, reopenNow, laterSeenAt), true);
assert.equal(
  resolveActiveCheckoutDisplayUntil(startedAt, "2026-06-30T12:10:00.000Z", reopenNow),
  "2026-06-30T12:03:00.000Z"
);

const occupancy = dog({
  current_status: "checked_in",
  display_status: "removed",
  status_started_at: "2026-06-30T08:00:00.000Z"
});
assert.equal(shouldExpireCheckinDog(occupancy, reopenNow), false);
assert.equal(shouldExpireCheckoutDog(occupancy, reopenNow), false);
assert.equal(getCheckinDisplayUntilAt(occupancy, laterSeenAt, reopenNow), null);

const migration = readFileSync("supabase/migrations/121_whiteboard_sync_signal.sql", "utf8");
assert.match(migration, /whiteboard_sync_signal_bump/);
assert.doesNotMatch(migration, /add table public\.live_transition_dogs/i);
assert.doesNotMatch(migration, /grant select on table public\.whiteboard_sync_signal to anon/i);
assert.doesNotMatch(migration, /animal_name|owner_name|raw_payload/);

console.log("announcement-expiry checks passed");
