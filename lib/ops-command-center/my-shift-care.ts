import type { TlBoardMedicationRow, TlDigiBoardSnapshot } from "@/lib/tl-digi-board/types";
import { currentMedicationPeriodAt, periodLabel } from "@/lib/tl-digi-board/medication-windows";
import {
  formatGingrFeedingReportDetail,
  formatGingrFeedingReportMealLabel,
  rowHasScheduledFeeding,
  type GingrFeedingReportRow
} from "@/lib/ops-command-center/gingr-feeding-report";
import {
  formatFeedingDetailLine,
  formatFeedingScheduleLabel
} from "@/lib/ops-command-center/gingr-reservation-feeding";
import type { LiveFloor } from "@/lib/ops-command-center/live-floor";
import {
  resolveFeedingReportRowForDog,
  type MyShiftGingrFeedingReportSnapshot
} from "@/lib/ops-command-center/my-shift-feeding-report-load";
import { gingrEmployeeFeedingReportUrl } from "@/lib/ruffops-checklist/gingr-links";
import type { MyShiftGingrFeedingCapability } from "@/lib/ops-command-center/my-shift-feeding-gingr";

export type MyShiftCareSource = "ok" | "stale" | "error" | "unavailable";

export type MyShiftCareSyncSlice = {
  source: MyShiftCareSource;
  /** Last successful Gingr refresh for this panel's data source. */
  lastSyncAt: string | null;
  /** Most recent sync attempt (may be newer than lastSyncAt when stale). */
  lastAttemptAt: string | null;
  message: string | null;
};

export type MyShiftMedicationStatusBadge = "Upcoming" | "Due now" | "Overdue" | "Administered";

export type MyShiftMedicationRow = {
  id: string;
  dogName: string;
  medicationName: string;
  detail: string | null;
  dueLabel: string | null;
  statusBadge: MyShiftMedicationStatusBadge;
  status: "due_now" | "scheduled" | "overdue" | "administered";
};

export type MyShiftAllergyRow = {
  id: string;
  dogName: string;
  animalId: string;
  photoUrl: string | null;
  documentedAllergy: string;
  dietary: string | null;
  careNotes: string | null;
  lastSyncedAt: string | null;
  category: string | null;
};

export type MyShiftFeedingRow = {
  id: string;
  dogName: string;
  animalId: string;
  photoUrl: string | null;
  mealLabel: string;
  foodQtyInstructions: string;
  statusLabel: string | null;
  category: string;
  lastSyncedAt: string | null;
};

export type MyShiftFeedingHandoff = {
  label: string;
  href: string;
  detail: string | null;
};

export type MyShiftGingrFeedingCapabilitySummary = {
  probedAt: string | null;
  endpoints: Array<{ name: string; httpStatus: number | null; available: boolean }>;
  scheduledMealsSupported: boolean;
};

export type MyShiftFeedingsPanel = {
  source: MyShiftCareSource;
  message: string | null;
  totalDue: number | null;
  rows: MyShiftFeedingRow[];
  handoff: MyShiftFeedingHandoff | null;
  gingrCapability: MyShiftGingrFeedingCapabilitySummary | null;
};

export type MyShiftCarePanels = {
  medications: {
    source: MyShiftCareSource;
    message: string | null;
    total: number;
    rows: MyShiftMedicationRow[];
    sync: MyShiftCareSyncSlice;
  };
  allergies: {
    source: MyShiftCareSource;
    message: string | null;
    total: number;
    rows: MyShiftAllergyRow[];
    sync: MyShiftCareSyncSlice;
  };
  feedings: MyShiftFeedingsPanel & { sync: MyShiftCareSyncSlice };
  atAGlance: {
    checkIns: number | null;
    checkOuts: number | null;
    medicationsDue: number | null;
    feedingsDue: number | null;
    bodyChecksSubmitted: number | null;
    dogsOnSite: number | null;
  };
};

const GINGR_CONFIG_ERROR = /gingr_api_key|not configured on this environment/i;
const GINGR_RATE_LIMIT = /rate limit/i;
/** TL medication snapshot older than this is surfaced as stale in My Shift care panel. */
export const MY_SHIFT_MED_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

function careSyncAgeMs(lastSyncAt: string | null, now: Date): number | null {
  if (!lastSyncAt) return null;
  const at = new Date(lastSyncAt).getTime();
  if (Number.isNaN(at)) return null;
  return now.getTime() - at;
}

function formatPacificSyncStamp(iso: string | null): string {
  if (!iso) return "unknown time";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(at);
}

export function isGingrFloorConfigError(message: string | null | undefined): boolean {
  return Boolean(message && GINGR_CONFIG_ERROR.test(message));
}

function medicationTimeLabel(row: TlBoardMedicationRow, now: Date): string | null {
  if (row.displayStatus === "administered") return null;
  const period = currentMedicationPeriodAt(now);
  if (row.scheduleKind === "am" || row.scheduleKind === "mid_day" || row.scheduleKind === "pm") {
    return periodLabel(row.scheduleKind);
  }
  if (row.scheduleKind === "other_special") {
    return row.gingrScheduleLabel || null;
  }
  if (row.scheduleKind === period && period) return periodLabel(period);
  return row.gingrScheduleLabel || null;
}

function medicationStatusBadge(row: TlBoardMedicationRow): MyShiftMedicationStatusBadge {
  if (row.displayStatus === "administered") return "Administered";
  if (row.displayStatus === "overdue") return "Overdue";
  if (
    row.displayStatus === "needs_medication" ||
    row.displayStatus === "prepared" ||
    row.displayStatus === "partially_administered" ||
    row.displayStatus === "refused"
  ) {
    return "Due now";
  }
  return "Upcoming";
}

function mapMedicationRow(row: TlBoardMedicationRow, now: Date): MyShiftMedicationRow {
  const statusBadge = medicationStatusBadge(row);
  const status =
    statusBadge === "Overdue"
      ? "overdue"
      : statusBadge === "Administered"
        ? "administered"
        : statusBadge === "Due now"
          ? "due_now"
          : "scheduled";
  return {
    id: `${row.gingrMedicationId}:${row.scheduleKind}`,
    dogName: row.dogName,
    medicationName: row.medicationName,
    detail: row.instructions ?? row.dosage ?? null,
    dueLabel: medicationTimeLabel(row, now),
    statusBadge,
    status
  };
}

function dedupeMedicationRows(rows: TlBoardMedicationRow[]): TlBoardMedicationRow[] {
  const rank = (row: TlBoardMedicationRow) => {
    if (row.displayStatus === "overdue") return 4;
    if (row.displayStatus === "needs_medication" || row.displayStatus === "prepared") return 3;
    if (row.displayStatus === "partially_administered" || row.displayStatus === "refused") return 2;
    if (row.displayStatus === "administered") return 0;
    return 1;
  };
  const byKey = new Map<string, TlBoardMedicationRow>();
  for (const row of rows) {
    const key = `${row.gingrMedicationId}:${row.scheduleKind}`;
    const existing = byKey.get(key);
    if (!existing || rank(row) > rank(existing)) byKey.set(key, row);
  }
  return [...byKey.values()];
}

function allergyCategory(allergy: string): string | null {
  const lower = allergy.toLowerCase();
  if (/chicken|beef|grain|dairy|protein|food|oat|peanut|soy|wheat|fish|lamb|pork|egg/i.test(lower)) return "Food";
  if (/pollen|grass|environment|dust|mite|mold/.test(lower)) return "Environmental";
  if (/flea|shampoo|detergent|latex|medicine|drug|antibiotic/.test(lower)) return "Medication / contact";
  return null;
}

function floorCareSource(floor: LiveFloor | null): MyShiftCareSource {
  if (!floor) return "unavailable";
  if (floor.error) return "error";
  if (floor.stale) return "stale";
  return "ok";
}

function floorSyncMessage(floor: LiveFloor | null, label: string): string | null {
  if (!floor) {
    return `${label} unavailable. Gingr floor sync has not loaded.`;
  }
  if (floor.error) {
    if (isGingrFloorConfigError(floor.error)) {
      return "Gingr floor sync is not configured on this environment (GINGR_API_KEY). Allergy and feeding panels cannot load live reservation data.";
    }
    if (GINGR_RATE_LIMIT.test(floor.error)) {
      return `${floor.error} ${label} will refresh on the next successful sync.`;
    }
    return floor.error;
  }
  if (floor.stale) {
    return `${label} list may be out of date. Last Gingr floor sync is stale.`;
  }
  return null;
}

const FEEDING_TEXT = /feed|meal|cup|kibble|diet|breakfast|dinner|lunch|scoop|portion|oz\b|gram/i;

function looksLikeFeedingText(value: string): boolean {
  return FEEDING_TEXT.test(value);
}

function resolveDogFeedingText(dog: LiveFloor["onSite"][number]): string | null {
  if (dog.feedingInstructions) return dog.feedingInstructions;
  if (dog.dietaryNotes && looksLikeFeedingText(dog.dietaryNotes) && !dog.allergies) {
    return dog.dietaryNotes;
  }
  if (dog.careNotes && looksLikeFeedingText(dog.careNotes)) return dog.careNotes;
  return null;
}

function feedingMealLabel(instructions: string): string {
  const lower = instructions.toLowerCase();
  if (/\b(am|breakfast|morning)\b/.test(lower)) return "Morning feeding";
  if (/\b(noon|mid-?day|lunch)\b/.test(lower)) return "Mid-day feeding";
  if (/\b(pm|dinner|evening|night)\b/.test(lower)) return "Evening feeding";
  return "Feeding instructions";
}

function buildAllergyRows(floor: LiveFloor | null): MyShiftAllergyRow[] {
  if (!floor?.onSite?.length || floor.error) return [];
  const rows: MyShiftAllergyRow[] = [];
  for (const dog of floor.onSite) {
    const documented = dog.allergies;
    if (!documented) continue;
    rows.push({
      id: `${dog.reservationId}:allergy`,
      dogName: dog.dogName,
      animalId: dog.animalId,
      photoUrl: dog.photoUrl,
      documentedAllergy: documented,
      dietary: dog.dietaryNotes && dog.dietaryNotes !== documented ? dog.dietaryNotes : null,
      careNotes: dog.careNotes,
      lastSyncedAt: floor.syncedAt,
      category: allergyCategory(documented)
    });
    if (rows.length >= 12) break;
  }
  return rows;
}

function mapReportRowToMyShift(
  dog: LiveFloor["onSite"][number],
  report: GingrFeedingReportRow,
  syncedAt: string | null
): MyShiftFeedingRow {
  return {
    id: `${dog.reservationId}:feeding-report`,
    dogName: dog.dogName,
    animalId: dog.animalId,
    photoUrl: dog.photoUrl,
    mealLabel: formatGingrFeedingReportMealLabel(report),
    foodQtyInstructions: formatGingrFeedingReportDetail(report),
    statusLabel: null,
    category: dog.category,
    lastSyncedAt: syncedAt
  };
}

function mapProfileOrTextRow(
  dog: LiveFloor["onSite"][number],
  syncedAt: string | null
): MyShiftFeedingRow | null {
  if (dog.feedingProfile && (dog.feedingProfile.feedingInstructions || dog.feedingProfile.feedingSchedule)) {
    return {
      id: `${dog.reservationId}:feeding-profile`,
      dogName: dog.dogName,
      animalId: dog.animalId,
      photoUrl: dog.photoUrl,
      mealLabel: formatFeedingScheduleLabel(dog.feedingProfile),
      foodQtyInstructions: formatFeedingDetailLine(dog.feedingProfile),
      statusLabel: null,
      category: dog.category,
      lastSyncedAt: syncedAt
    };
  }
  const instructions = resolveDogFeedingText(dog);
  if (!instructions) return null;
  return {
    id: `${dog.reservationId}:feeding`,
    dogName: dog.dogName,
    animalId: dog.animalId,
    photoUrl: dog.photoUrl,
    mealLabel: feedingMealLabel(instructions),
    foodQtyInstructions: instructions,
    statusLabel: null,
    category: dog.category,
    lastSyncedAt: syncedAt
  };
}

function buildFeedingRows(
  floor: LiveFloor | null,
  feedingReport: MyShiftGingrFeedingReportSnapshot | null | undefined
): MyShiftFeedingRow[] {
  if (!floor?.onSite?.length || floor.error) return [];
  const rows: MyShiftFeedingRow[] = [];
  const syncedAt = feedingReport?.syncedAt ?? floor.syncedAt;
  for (const dog of floor.onSite) {
    const report = resolveFeedingReportRowForDog(dog, feedingReport);
    if (report && (rowHasScheduledFeeding(report) || report.instructions || report.amount)) {
      rows.push(mapReportRowToMyShift(dog, report, syncedAt));
    } else {
      const fallback = mapProfileOrTextRow(dog, floor.syncedAt);
      if (fallback) rows.push(fallback);
    }
    if (rows.length >= 12) break;
  }
  return rows;
}

function formatGingrCapabilityGap(capability: MyShiftGingrFeedingCapability | null | undefined): string | null {
  if (!capability?.endpoints?.length) return null;
  const parts = capability.endpoints.map((e) => `${e.name} → HTTP ${e.httpStatus ?? "n/a"}`);
  return `No parseable Feeding Report rows from Partner API probes (${parts.join("; ")}). Use Gingr Feeding Report (reports.gingrapp.com) for authoritative schedules.`;
}

export function buildMyShiftCarePanels(input: {
  tlBoard: TlDigiBoardSnapshot | null;
  tlBoardLoadError?: string | null;
  liveFloor: LiveFloor | null;
  bodyChecksSubmittedToday?: number | null;
  checkIns?: number | null;
  checkOuts?: number | null;
  feedingGingrCapability?: MyShiftGingrFeedingCapability | null;
  feedingReport?: MyShiftGingrFeedingReportSnapshot | null;
  now?: Date;
}): MyShiftCarePanels {
  const now = input.now ?? new Date();
  const meta = input.tlBoard?.meta;
  const medSyncAt = meta?.lastSuccessfulSyncAt ?? input.tlBoard?.generatedAt ?? null;
  const medAgeMs = careSyncAgeMs(medSyncAt, now);
  const medHealth = meta?.medicationsHealth ?? "unevaluated";
  let medSource: MyShiftCareSource =
    medHealth === "ok"
      ? meta?.isStale
        ? "stale"
        : "ok"
      : medHealth === "stale"
        ? "stale"
        : medHealth === "error"
          ? "error"
          : input.tlBoard
            ? "stale"
            : "unavailable";

  if (
    medSource === "ok" &&
    medAgeMs !== null &&
    medAgeMs > MY_SHIFT_MED_STALE_AFTER_MS
  ) {
    medSource = "stale";
  }

  const medSyncDayPt = medSyncAt ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(medSyncAt)) : null;
  const todayPt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
  if (
    medSyncDayPt === todayPt &&
    medHealth === "ok" &&
    medAgeMs !== null &&
    medAgeMs <= MY_SHIFT_MED_STALE_AFTER_MS
  ) {
    medSource = "ok";
  }

  const medAttemptAt = meta?.lastAttemptAt ?? null;
  const medMessage =
    medSource === "error"
      ? meta?.lastError || input.tlBoardLoadError || "Medication sync failed. Retry from Live Ops or TL board."
        : medSource === "stale"
        ? medAgeMs !== null && medAgeMs > MY_SHIFT_MED_STALE_AFTER_MS
          ? `Medication list is stale — last Gingr sync was ${formatPacificSyncStamp(medSyncAt)} (over 24 hours ago).${
              medAttemptAt && medAttemptAt !== medSyncAt
                ? ` Last sync attempt ${formatPacificSyncStamp(medAttemptAt)}.`
                : ""
            } Confirm due counts in Gingr or on the Team Lead board if unsure.`
          : "Medication list may be out of date. Gingr sync is catching up — refresh in a moment."
        : medSource === "unavailable"
          ? "Medication schedule unavailable. Team Lead board snapshot has not loaded yet."
          : null;

  const rawMedRows = input.tlBoard
    ? dedupeMedicationRows([...(input.tlBoard.overdue ?? []), ...(input.tlBoard.current ?? [])])
    : [];
  const activeMedRows = rawMedRows.filter((row) => row.displayStatus !== "administered");
  const medicationRows = activeMedRows
    .sort((a, b) => {
      const order = (r: TlBoardMedicationRow) =>
        r.displayStatus === "overdue" ? 0 : r.displayStatus === "needs_medication" ? 1 : 2;
      return order(a) - order(b);
    })
    .slice(0, 8)
    .map((row) => mapMedicationRow(row, now));

  const medTotal = input.tlBoard?.summary?.remaining ?? activeMedRows.length;

  const floor = input.liveFloor;
  const allergySource = floorCareSource(floor);
  const feedingSource = floorCareSource(floor);
  const allergyRows = buildAllergyRows(floor);
  const feedingRows = buildFeedingRows(floor, input.feedingReport);

  const allergyMessage = floorSyncMessage(floor, "Allergy");
  const capabilityGap = formatGingrCapabilityGap(input.feedingGingrCapability);
  const feedingMessage =
    floorSyncMessage(floor, "Feeding") ??
    (feedingSource === "ok" && !feedingRows.length
      ? capabilityGap ??
        "No feeding instructions on file for dogs currently checked in. Record meals in Gingr Feeding Report when instructions are not on the reservation."
      : null);

  const feedingHandoff: MyShiftFeedingHandoff | null =
    feedingSource === "ok" && !feedingRows.length
      ? {
          label: "Open Gingr Feeding Report",
          href: gingrEmployeeFeedingReportUrl(),
          detail:
            "My Shift shows read-only schedules when the Feeding Report API returns data. Meal logging stays in Gingr Feeding Report — not written back from Fitdog."
        }
      : null;

  const gingrCapability: MyShiftGingrFeedingCapabilitySummary | null = input.feedingGingrCapability
    ? {
        probedAt: input.feedingGingrCapability.probedAt,
        endpoints: input.feedingGingrCapability.endpoints,
        scheduledMealsSupported: input.feedingGingrCapability.scheduledMealsSupported
      }
    : null;

  const floorSyncAt = floor?.syncedAt ?? null;

  const dogsOnSite = floor?.onSite.length ?? null;
  const medsDue = input.tlBoard?.summary?.remaining ?? input.tlBoard?.summary?.due ?? null;

  return {
    medications: {
      source: medSource,
      message: medMessage,
      total: medTotal,
      rows: medicationRows,
      sync: {
        source: medSource,
        lastSyncAt: medSyncAt,
        lastAttemptAt: medAttemptAt,
        message: medMessage
      }
    },
    allergies: {
      source: allergySource,
      message: allergyMessage,
      total: allergyRows.length,
      rows: allergyRows,
      sync: {
        source: allergySource,
        lastSyncAt: floorSyncAt,
        lastAttemptAt: floorSyncAt,
        message: allergyMessage
      }
    },
    feedings: {
      source: feedingSource,
      message: feedingMessage,
      totalDue: feedingRows.length || null,
      rows: feedingRows,
      handoff: feedingHandoff,
      gingrCapability,
      sync: {
        source: feedingSource,
        lastSyncAt: floorSyncAt,
        lastAttemptAt: floorSyncAt,
        message: feedingMessage
      }
    },
    atAGlance: {
      checkIns: input.checkIns ?? floor?.arrivedToday ?? null,
      checkOuts:
        input.checkOuts ??
        (floor ? floor.pickupsRemaining.length + floor.overduePickups.length + floor.leftToday : null),
      medicationsDue: medsDue,
      feedingsDue: feedingRows.length || null,
      bodyChecksSubmitted: input.bodyChecksSubmittedToday ?? null,
      dogsOnSite
    }
  };
}