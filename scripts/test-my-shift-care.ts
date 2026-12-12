import assert from "node:assert/strict";
import { buildMyShiftCarePanels } from "../lib/ops-command-center/my-shift-care";
import type { LiveFloor } from "../lib/ops-command-center/live-floor";
import type { TlDigiBoardSnapshot } from "../lib/tl-digi-board/types";

const floor: LiveFloor = {
  businessDate: "2026-12-11",
  tomorrowDate: "2026-12-12",
  syncedAt: "2026-12-11T20:00:00.000Z",
  stale: false,
  error: null,
  onSite: [
    {
      reservationId: "r1",
      animalId: "a1",
      dogName: "Daisy",
      breed: null,
      ownerName: "Owner",
      serviceType: "Daycare",
      category: "daycare",
      startsAt: "2026-12-11",
      endsAt: "2026-12-11",
      checkedInAt: "2026-12-11T08:00:00.000Z",
      allergies: "Chicken, grain",
      medicines: null,
      hasNotes: false,
      photoUrl: null,
      dietaryNotes: "Grain-free kibble",
      feedingInstructions: "1 cup AM",
      feedingProfile: null,
      careNotes: "Sensitive stomach"
    }
  ],
  onSiteByCategory: { boarding: 0, daycare: 1, training: 0, grooming: 0, outing: 0, other: 0 },
  pickupsRemaining: [],
  overduePickups: [],
  arrivalsExpected: [],
  lateArrivals: [],
  leftToday: 2,
  arrivedToday: 3,
  medicalWatch: [],
  tomorrow: { arrivals: 0, byCategory: { boarding: 0, daycare: 0, training: 0, grooming: 0, outing: 0, other: 0 }, unconfirmed: 0, boardingArrivals: [] }
};

const tlBoard = {
  overdue: [],
  current: [
    {
      gingrMedicationId: "m1",
      gingrAnimalId: "a1",
      gingrReservationId: "r1",
      dogName: "Daisy",
      photoUrl: null,
      lodgingLabel: null,
      lodgingAreaKey: null,
      lodgingRunName: null,
      gingrScheduleLabel: "AM",
      scheduleKind: "am",
      medicationName: "Apoquel",
      dosage: "1 tab",
      instructions: null,
      notes: null,
      administrationStatus: "not_administered",
      administeredAt: null,
      displayStatus: "needs_medication",
      evaluatedPeriod: "am",
      overdueSourcePeriod: null
    }
  ],
  summary: { due: 1, completed: 0, remaining: 1, overdue: 0 },
  additionalServices: [],
  servicesSummary: { due: 0, completed: 0, remaining: 0, knownIncomplete: 0, completionUnknown: 0 },
  packageGroupWalks: [],
  packageGroupWalksSummary: { due: 0, completed: 0, remaining: 0 },
  meta: {
    timezone: "America/Los_Angeles",
    currentPeriod: "am",
    gingrSyncHealth: "healthy",
    lastSuccessfulSyncAt: "2026-12-11T20:00:00.000Z",
    lastAttemptAt: "2026-12-11T20:00:00.000Z",
    lastError: null,
    isStale: false,
    allClear: false,
    medicationsHealth: "ok",
    servicesHealth: "ok",
    packageGroupWalksHealth: "ok",
    medicationsAllClear: false,
    servicesAllClear: true,
    packageGroupWalksAllClear: true,
    boardState: "LIVE",
    nextPeriod: "midday",
    nextPeriodStartsAt: null,
    administrationStatusAvailable: true,
    servicesCompletionStatusAvailable: true,
    servicesCompletionAudit: null
  },
  medications: [],
  generatedAt: "2026-12-11T20:00:00.000Z"
} as TlDigiBoardSnapshot;

const panels = buildMyShiftCarePanels({
  tlBoard,
  liveFloor: floor,
  bodyChecksSubmittedToday: 4,
  checkIns: 3,
  checkOuts: 2
});

assert.equal(panels.medications.rows.length, 1);
assert.equal(panels.medications.rows[0]?.statusBadge, "Due now");
assert.equal(panels.allergies.rows[0]?.dogName, "Daisy");
assert.equal(panels.allergies.rows[0]?.documentedAllergy, "Chicken, grain");
assert.equal(panels.feedings.rows.length, 1);
assert.equal(panels.feedings.rows[0]?.foodQtyInstructions, "1 cup AM");
assert.equal(panels.atAGlance.checkIns, 3);

const staleMedBoard = {
  ...tlBoard,
  meta: {
    ...tlBoard.meta,
    medicationsHealth: "ok",
    isStale: false,
    lastSuccessfulSyncAt: "2026-11-25T05:58:16.291Z"
  },
  generatedAt: "2026-11-25T06:00:00.000Z"
} as TlDigiBoardSnapshot;
const staleMeds = buildMyShiftCarePanels({
  tlBoard: staleMedBoard,
  liveFloor: floor,
  now: new Date("2026-12-12T12:00:00.000Z")
});
assert.equal(staleMeds.medications.source, "stale");
assert.match(staleMeds.medications.message ?? "", /over 24 hours/i);

const blockedFloor = { ...floor, error: "GINGR_API_KEY is not configured on this environment." };
const blocked = buildMyShiftCarePanels({ tlBoard, liveFloor: blockedFloor });
assert.equal(blocked.allergies.rows.length, 0);
assert.match(blocked.allergies.message ?? "", /GINGR_API_KEY/i);
assert.equal(blocked.feedings.rows.length, 0);
assert.ok(panels.feedings.handoff === null);

const emptyFeedOk = buildMyShiftCarePanels({
  tlBoard,
  liveFloor: { ...floor, onSite: floor.onSite.map((d) => ({ ...d, feedingInstructions: null, dietaryNotes: null, careNotes: null })) },
  feedingGingrCapability: {
    probedAt: "2026-12-12T00:00:00.000Z",
    reservationId: "r1",
    animalId: "a1",
    endpoints: [{ name: "/api/v1/get_feeding_report_history", httpStatus: 404, available: false }],
    scheduledMealsSupported: false,
    parsedMealRows: 0
  }
});
assert.ok(emptyFeedOk.feedings.handoff?.href.includes("gingrapp.com"));
assert.match(emptyFeedOk.feedings.message ?? "", /get_feeding_report_history/i);
assert.equal(panels.atAGlance.bodyChecksSubmitted, 4);
assert.equal(panels.atAGlance.dogsOnSite, 1);

const dietaryOnlyFloor = {
  ...floor,
  onSite: [
    {
      ...floor.onSite[0]!,
      allergies: null,
      dietaryNotes: "Grain-free kibble only"
    }
  ]
};
const dietaryOnly = buildMyShiftCarePanels({ tlBoard, liveFloor: dietaryOnlyFloor });
assert.equal(dietaryOnly.allergies.rows.length, 0);

console.log("test-my-shift-care: ok");