import assert from "node:assert/strict";
import {
  feedingForActiveDay,
  feedingRecordKey,
  parseFeedingContract,
  parseStoredFeedingSnapshot,
  unavailableFeeding,
  reconcileGingrFeeding
} from "../lib/tl-digi-board/gingr-feeding";
import { runScheduledTlCareSync, scheduledCareHealth } from "../lib/tl-digi-board/scheduled-sync";

// Local contract fixtures only. The IDs are deliberately arbitrary and never written to the live configuration.
const contract = parseFeedingContract(JSON.stringify({
  dateBasis: "timestamp_in_la",
  statuses: {
    701: { label: "Fixture pending", outcome: "pending" },
    702: { label: "Fixture completed", outcome: "completed" },
    703: { label: "Fixture refused", outcome: "refused" }
  }
}));
assert.ok(contract);
assert.equal(parseFeedingContract('{"dateBasis":"utc_calendar_date","statuses":{"1":{"label":"Inferred","outcome":"assumed"}}}'), null);
assert.equal(parseFeedingContract(undefined), null);

const reservation = { reservationId: "19", animalId: "123", dogName: "Fixture" };
const serviceDate = "2026-12-04";
const schedules = { data: { id: 123, attributes: { schedules: [
  { id: 26, feedingSchedule: { name: "Morning" } },
  { id: 27, feedingSchedule: { name: "Evening" } },
  { id: 28, feedingSchedule: { name: "Special" } }
] } } };
const event = (id: number, status: number | null, editedAt = "2026-12-04T16:30:00Z") => ({
  attributes: { bookingId: 19, feedingScheduleId: id, date: "2026-12-04T16:00:00Z",
    feedingReportStatusId: status, lastEditedAt: editedAt }
});

const result = reconcileGingrFeeding(reservation, schedules, {
  data: [
    event(26, 701),
    event(26, 702, "2026-12-04T16:31:00Z"),
    event(27, null)
  ]
}, serviceDate, contract);
assert.deepEqual(result.map((row) => row.outcome), ["completed", "verification_required", "verification_required"]);
const previous = new Map(result.map((row) => [feedingRecordKey(row), row]));

const outdated = reconcileGingrFeeding(reservation, schedules, {
  data: [event(26, 701), event(27, 799)]
}, serviceDate, contract, previous);
assert.deepEqual(outdated.map((row) => row.outcome), [
  "verification_required", "verification_required", "verification_required"
]);
assert.equal(outdated[0].lastKnownOutcome, "completed");
assert.equal(outdated[0].editedAt, result[0].editedAt);

const recovered = reconcileGingrFeeding(reservation, schedules, {
  data: [event(26, 702, "2026-12-04T16:31:00Z"), event(27, 701), event(28, 703)]
}, serviceDate, contract, new Map(outdated.map((row) => [feedingRecordKey(row), row])));
assert.deepEqual(recovered.map((row) => row.outcome), ["completed", "pending", "refused"]);

const noTimestamp = (status: number) => ({
  attributes: { ...event(26, status).attributes, lastEditedAt: null }
});
const firstUndated = reconcileGingrFeeding(reservation, schedules, {
  data: [noTimestamp(702)]
}, serviceDate, contract)[0];
assert.equal(reconcileGingrFeeding(reservation, schedules, {
  data: [noTimestamp(701)]
}, serviceDate, contract, new Map([[feedingRecordKey(firstUndated), firstUndated]]))[0].outcome, "verification_required");

const corrected = reconcileGingrFeeding(reservation, schedules, {
  data: [event(26, 703, "2026-12-04T16:32:00Z"), event(27, 701), event(28, 703)]
}, serviceDate, contract, previous);
assert.equal(corrected[0].outcome, "refused");

const conflict = reconcileGingrFeeding(reservation, schedules, {
  data: [event(26, 701), event(26, 702)]
}, serviceDate, contract);
assert.equal(conflict[0].outcome, "verification_required");
assert.throws(() => reconcileGingrFeeding(reservation, schedules, {
  data: [], links: { next: "/next" }
}, serviceDate, contract), /incomplete/);
assert.throws(() => reconcileGingrFeeding(reservation, schedules, {
  data: [{ attributes: { ...event(26, 701).attributes, bookingId: 20 } }]
}, serviceDate, contract), /identity/);

const checkedAt = "2026-12-04T16:33:00.000Z";
const snapshot = parseStoredFeedingSnapshot({ verified: true, checkedAt, rows: recovered });
assert.equal(feedingForActiveDay(snapshot, new Date("2026-12-04T16:34:00Z"))?.verified, true);
assert.equal(feedingForActiveDay(snapshot, new Date("2026-12-04T18:00:00Z"))?.verified, false);
assert.equal(feedingForActiveDay(snapshot, new Date("2026-12-05T08:00:00Z"))?.rows.length, 0);
assert.equal(parseStoredFeedingSnapshot({ verified: true, checkedAt, rows: result })?.verified, false);

async function main() {
  delete process.env.TL_GINGR_FEEDING_CONTRACT;
  delete process.env.TL_MEDICATION_SYNC_ENABLED;
  delete process.env.TL_FEEDING_SYNC_ENABLED;
  const gated = await runScheduledTlCareSync("2026-12-04T16:34");
  assert.equal(gated.ok, true);
  assert.equal(gated.medication.health, "disabled");
  assert.equal(gated.feeding.health, "disabled");
  assert.equal(unavailableFeeding(checkedAt, snapshot, "source_error").lastSuccessfulSyncAt, checkedAt);

  const now = Date.parse(checkedAt);
  const state = {
    meta: { medicationsHealth: "ok", lastMedicationSyncAt: checkedAt },
    feeding: unavailableFeeding(checkedAt, snapshot, "source_error")
  } as Parameters<typeof scheduledCareHealth>[1];
  assert.equal(scheduledCareHealth({ medication: true, feeding: false }, state, now).ok, true);
  const both = scheduledCareHealth({ medication: true, feeding: true }, state, now);
  assert.equal(both.ok, false);
  assert.equal(both.medication.health, "ok");
  assert.equal(both.feeding.health, "source_error");
  assert.equal(both.feeding.lastSuccessfulSyncAt, checkedAt);
  const feedingOnly = scheduledCareHealth({ medication: false, feeding: true }, {
    ...state!, feeding: snapshot
  }, now);
  assert.equal(feedingOnly.ok, true);
  assert.equal(feedingOnly.medication.health, "disabled");
  console.log("test-tl-gingr-feeding: ok");
}

void main();
