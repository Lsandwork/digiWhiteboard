import assert from "node:assert/strict";
import {
  dismissStaffNoticesInState,
  selectVisibleStaffNotice,
  suspendNoticesForFighterRotation,
  type StaffPushNotice
} from "../lib/staff/push-notices";
import { attachStaffHandling, toStaffHandlingCard, type StaffHandlingProfile } from "../lib/staff/staff-handling-profiles";

const nowMs = Date.now();
const now = new Date(nowMs).toISOString();

function notice(partial: Partial<StaffPushNotice> & Pick<StaffPushNotice, "id" | "message">): StaffPushNotice {
  return {
    title: partial.title ?? "Yard note",
    priority: "normal",
    display_mode: "normal",
    display_duration_minutes: 15,
    created_by: "floor@fitdog.test",
    updated_by: "floor@fitdog.test",
    is_active: true,
    is_default: false,
    pushed_at: now,
    expires_at: new Date(nowMs + 15 * 60 * 1000).toISOString(),
    cleared_at: null,
    created_at: now,
    updated_at: now,
    ...partial
  };
}

const yard = notice({ id: "yard", message: "Small yard is closed for cleaning", title: "Yard check" });
const suspended = suspendNoticesForFighterRotation([yard], "webhook", now);
assert.equal(suspended[0]?.is_active, false);
assert.equal(suspended[0]?.cleared_at, null);
assert.equal(suspended[0]?.suspended_for_fighter_rotation, true);

const fighter = notice({
  id: "fr",
  title: "FIGHTER / ROTATIONS",
  message: "FRNOTICE1\nSample",
  source: "fighter_rotation",
  priority: "urgent",
  display_mode: "urgent",
  expires_at: new Date(nowMs + 120_000).toISOString(),
  is_active: true
});
assert.equal(selectVisibleStaffNotice([fighter, ...suspended], nowMs)?.id, "fr");
assert.equal(selectVisibleStaffNotice([fighter, ...suspended], nowMs + 121_000)?.id, "yard");
assert.equal(selectVisibleStaffNotice([fighter, ...suspended], nowMs + 121_000)?.message, "Small yard is closed for cleaning");

const resumed = dismissStaffNoticesInState({ notices: [fighter, ...suspended] }, "floor@fitdog.test");
assert.equal(resumed.notices.find((row) => row.id === "fr")?.cleared_at == null, false);
assert.equal(resumed.notices.find((row) => row.id === "yard")?.is_active, true);
assert.equal(resumed.notices.find((row) => row.id === "yard")?.cleared_at, null);

const profile: StaffHandlingProfile = {
  animalId: "animal-1",
  fighter: true,
  rotation: true,
  comments: [{ kind: "fighter", text: "Keep separate from the other large dog in yard two for the whole visit, and use two handlers at the gate." }],
  updatedAt: now
};
const card = toStaffHandlingCard(profile);
assert.equal(card?.fighter, true);
assert.equal(card?.rotation, true);
assert.equal(
  card?.instruction,
  "Keep separate from the other large dog in yard two for the whole visit, and use two handlers at the gate."
);
assert.equal(card?.instruction?.includes("Keep separate"), true);
assert.equal((card?.instruction?.match(/Keep separate/g) ?? []).length, 1);

const source = [{ gingr_animal_id: "animal-1", notes: "private medication note" }];
const projected = [{ id: "dog-1", name: "Sample" }];
const profiles = new Map([["animal-1", profile]]);
const revealed = attachStaffHandling(source, projected, profiles, true);
assert.equal(revealed[0]?.handling?.fighter, true);
assert.equal("notes" in (revealed[0] ?? {}), false);
const withheld = attachStaffHandling(source, projected, profiles, false);
assert.equal(withheld[0]?.handling, undefined);
assert.equal(JSON.stringify(withheld).includes("Keep separate"), false);
assert.equal(JSON.stringify(withheld).includes("animal-1"), false);

console.log("staff-notice-queue: ok");
