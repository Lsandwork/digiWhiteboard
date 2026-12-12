import assert from "node:assert/strict";
import {
  formatGingrFeedingReportDetail,
  formatGingrFeedingReportMealLabel,
  parseGingrFeedingReportPayload,
  parseGingrFeedingReportPeriodCell,
  rowHasScheduledFeeding
} from "../lib/ops-command-center/gingr-feeding-report";
import { buildMyShiftCarePanels } from "../lib/ops-command-center/my-shift-care";
import type { LiveFloor } from "../lib/ops-command-center/live-floor";

assert.equal(parseGingrFeedingReportPeriodCell("1 CUP").scheduled, true);
assert.equal(parseGingrFeedingReportPeriodCell("1 CUP").detail, "1 CUP");
assert.equal(parseGingrFeedingReportPeriodCell("Fed").scheduled, true);
assert.equal(parseGingrFeedingReportPeriodCell(false).scheduled, false);

const samplePayload = {
  success: true,
  data: [
    {
      animal: "Maggie",
      animal_id: "115",
      reservation_id: "953",
      type: "Kibble",
      units: "Cups",
      amount: "1",
      schedule: "Twice daily",
      instructions: "Slow feeder",
      am: "1",
      lunch: "",
      pm: "1",
      night: "0",
      owner_providing_food: "0"
    }
  ]
};

const parsed = parseGingrFeedingReportPayload(samplePayload, "feeding_report");
assert.equal(parsed.length, 1);
const row = parsed[0]!;
assert.ok(rowHasScheduledFeeding(row));
assert.match(formatGingrFeedingReportMealLabel(row), /Twice daily|AM|PM/i);
assert.match(formatGingrFeedingReportDetail(row), /Kibble|Slow feeder/i);
assert.equal(row.periods.lunch.scheduled, false);

const floor: LiveFloor = {
  businessDate: "2026-12-11",
  tomorrowDate: "2026-12-12",
  syncedAt: "2026-12-11T20:00:00.000Z",
  stale: false,
  error: null,
  onSite: [
    {
      reservationId: "953",
      animalId: "115",
      dogName: "Maggie",
      breed: null,
      ownerName: "Holbrook",
      serviceType: "Boarding",
      category: "boarding",
      startsAt: "2026-12-11",
      endsAt: "2026-12-12",
      checkedInAt: "2026-12-11T08:00:00.000Z",
      allergies: null,
      medicines: null,
      hasNotes: false,
      photoUrl: null,
      dietaryNotes: null,
      feedingInstructions: null,
      feedingProfile: null,
      careNotes: null
    }
  ],
  onSiteByCategory: { boarding: 1, daycare: 0, training: 0, grooming: 0, outing: 0, other: 0 },
  pickupsRemaining: [],
  overduePickups: [],
  arrivalsExpected: [],
  lateArrivals: [],
  leftToday: 0,
  arrivedToday: 1,
  medicalWatch: [],
  tomorrow: {
    arrivals: 0,
    byCategory: { boarding: 0, daycare: 0, training: 0, grooming: 0, outing: 0, other: 0 },
    unconfirmed: 0,
    boardingArrivals: []
  }
};

const panels = buildMyShiftCarePanels({
  tlBoard: null,
  liveFloor: floor,
  feedingReport: {
    syncedAt: "2026-12-11T20:05:00.000Z",
    businessDate: "2026-12-11",
    rowsByReservationId: { "953": row },
    rowsByAnimalId: { "115": row },
    source: "feeding_report",
    loadedReservations: 0,
    error: null
  }
});

assert.equal(panels.feedings.rows.length, 1);
assert.equal(panels.feedings.rows[0]?.statusLabel, null);
assert.match(panels.feedings.rows[0]?.mealLabel ?? "", /Twice daily|Scheduled/i);

console.log("test-gingr-feeding-report: ok");