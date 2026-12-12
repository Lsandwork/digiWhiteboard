import assert from "node:assert/strict";
import { emptyOpsCommandCenterSnapshot } from "../lib/ops-command-center/snapshot-empty";
import {
  myShiftHasRenderableLiveData,
  myShiftNeedsBackgroundMedicationSync,
  myShiftShowGlobalSkeleton,
  pacificDateKey
} from "../lib/ops-command-center/my-shift-client";

const empty = emptyOpsCommandCenterSnapshot({
  email: "test@example.com",
  roleKey: "super_admin",
  roleLabel: "Super Admin"
});
assert.equal(myShiftHasRenderableLiveData(empty), false);
assert.equal(myShiftShowGlobalSkeleton(empty, true), true);
assert.equal(myShiftShowGlobalSkeleton(empty, false), false);

const withDogs = {
  ...empty,
  pending: false,
  facilityPulse: { ...empty.facilityPulse, dogsToday: 12 }
};
assert.equal(myShiftHasRenderableLiveData(withDogs), true);
assert.equal(myShiftShowGlobalSkeleton(withDogs, true), false);

assert.equal(myShiftNeedsBackgroundMedicationSync(undefined), true);
const today = new Date().toISOString();
const freshCare = {
  medications: {
    total: 0,
    rows: [],
    source: "ok" as const,
    message: null,
    sync: { lastSyncAt: today, lastAttemptAt: today, lastError: null }
  }
};
assert.equal(myShiftNeedsBackgroundMedicationSync(freshCare as never), false);

const staleCare = {
  medications: {
    total: 1,
    rows: [],
    source: "stale" as const,
    message: "Medication data is over 24 hours old.",
    sync: { lastSyncAt: "2025-11-24T00:00:00.000Z", lastAttemptAt: null, lastError: null }
  }
};
assert.equal(myShiftNeedsBackgroundMedicationSync(staleCare as never), true);

const pt = pacificDateKey(new Date("2026-12-12T08:00:00.000Z"));
assert.match(pt, /^\d{4}-\d{2}-\d{2}$/);

console.log("my-shift-client: ok");