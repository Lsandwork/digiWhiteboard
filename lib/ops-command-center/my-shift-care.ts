import type { TlBoardMedicationRow, TlDigiBoardSnapshot } from "@/lib/tl-digi-board/types";
import { currentMedicationPeriodAt, periodLabel } from "@/lib/tl-digi-board/medication-windows";
import type { LiveFloor } from "@/lib/ops-command-center/live-floor";

export type MyShiftCareSource = "ok" | "stale" | "error" | "unavailable";

export type MyShiftMedicationRow = {
  id: string;
  dogName: string;
  medicationName: string;
  detail: string | null;
  dueLabel: string | null;
  status: "due_now" | "scheduled" | "overdue" | "administered";
};

export type MyShiftAllergyRow = {
  id: string;
  dogName: string;
  trigger: string;
  category: string | null;
};

export type MyShiftFeedingsPanel = {
  source: MyShiftCareSource;
  message: string | null;
  totalDue: number | null;
};

export type MyShiftCarePanels = {
  medications: {
    source: MyShiftCareSource;
    message: string | null;
    total: number;
    rows: MyShiftMedicationRow[];
  };
  allergies: {
    source: MyShiftCareSource;
    message: string | null;
    total: number;
    rows: MyShiftAllergyRow[];
  };
  feedings: MyShiftFeedingsPanel;
  atAGlance: {
    checkIns: number | null;
    checkOuts: number | null;
    medicationsDue: number | null;
    feedingsDue: number | null;
    bodyChecksSubmitted: number | null;
    dogsOnSite: number | null;
  };
};

function medicationDueLabel(row: TlBoardMedicationRow, now: Date): string | null {
  if (row.displayStatus === "overdue") return "Due now";
  if (row.displayStatus === "administered") return null;
  const period = currentMedicationPeriodAt(now);
  if (row.scheduleKind === "other_special") return row.medicationName;
  if (row.scheduleKind === period && period) return periodLabel(period);
  if (row.scheduleKind === "am" || row.scheduleKind === "mid_day" || row.scheduleKind === "pm") {
    return periodLabel(row.scheduleKind);
  }
  return row.gingrScheduleLabel || row.medicationName;
}

function mapMedicationRow(row: TlBoardMedicationRow, now: Date): MyShiftMedicationRow {
  const status =
    row.displayStatus === "overdue"
      ? "overdue"
      : row.displayStatus === "administered"
        ? "administered"
        : row.displayStatus === "needs_medication" || row.displayStatus === "prepared"
          ? "due_now"
          : "scheduled";
  return {
    id: row.gingrMedicationId,
    dogName: row.dogName,
    medicationName: row.medicationName,
    detail: row.instructions ?? null,
    dueLabel: medicationDueLabel(row, now),
    status
  };
}

function allergyCategory(allergy: string): string | null {
  const lower = allergy.toLowerCase();
  if (/chicken|beef|grain|dairy|protein|food/.test(lower)) return "Food";
  if (/pollen|grass|environment|dust/.test(lower)) return "Environmental";
  return "Sensitivity";
}

function splitAllergyTokens(value: string): string[] {
  return value
    .split(/[,;/]|(?:\s+and\s+)/i)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 3);
}

export function buildMyShiftCarePanels(input: {
  tlBoard: TlDigiBoardSnapshot | null;
  tlBoardLoadError?: string | null;
  liveFloor: LiveFloor | null;
  bodyChecksSubmittedToday?: number | null;
  checkIns?: number | null;
  checkOuts?: number | null;
  now?: Date;
}): MyShiftCarePanels {
  const now = input.now ?? new Date();
  const meta = input.tlBoard?.meta;
  const medHealth = meta?.medicationsHealth ?? "unevaluated";
  const medSource: MyShiftCareSource =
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

  const medMessage =
    medSource === "error"
      ? meta?.lastError || input.tlBoardLoadError || "Medication sync failed. Retry from Live Ops or TL board."
      : medSource === "stale"
        ? "Medication list may be out of date. Last Gingr sync is stale."
        : medSource === "unavailable"
          ? "Medication schedule unavailable. Team Lead board snapshot has not loaded yet."
          : null;

  const medicationRows = input.tlBoard
    ? [...(input.tlBoard.overdue ?? []), ...(input.tlBoard.current ?? [])]
        .filter((row) => row.displayStatus !== "administered")
        .slice(0, 8)
        .map((row) => mapMedicationRow(row, now))
    : [];

  const floor = input.liveFloor;
  const floorStale = floor?.stale || floor?.error;
  const allergySource: MyShiftCareSource = !floor
    ? "unavailable"
    : floor.error
      ? "error"
      : floorStale
        ? "stale"
        : "ok";

  const allergyRows: MyShiftAllergyRow[] = [];
  if (floor?.onSite?.length) {
    for (const dog of floor.onSite) {
      if (!dog.allergies) continue;
      const tokens = splitAllergyTokens(dog.allergies);
      const trigger = tokens[0] ?? dog.allergies;
      allergyRows.push({
        id: `${dog.reservationId}:allergy`,
        dogName: dog.dogName,
        trigger,
        category: allergyCategory(trigger)
      });
      if (allergyRows.length >= 8) break;
    }
  }

  const dogsOnSite = floor?.onSite.length ?? null;
  const medsDue = input.tlBoard?.summary?.remaining ?? input.tlBoard?.summary?.due ?? null;

  return {
    medications: {
      source: medSource,
      message: medMessage,
      total: input.tlBoard?.summary?.due ?? medicationRows.length,
      rows: medicationRows
    },
    allergies: {
      source: allergySource,
      message: !floor
        ? "On-site allergy data unavailable. Gingr floor sync has not loaded."
        : floor.error
          ? floor.error
          : floorStale
            ? "Allergy list may be out of date. Showing last Gingr floor snapshot."
            : null,
      total: allergyRows.length,
      rows: allergyRows
    },
    feedings: {
      source: "unavailable",
      message:
        "Scheduled feedings are not synced into RuffOps yet. Use Gingr animal feeding notes and Team Log for handoffs.",
      totalDue: null
    },
    atAGlance: {
      checkIns: input.checkIns ?? floor?.arrivedToday ?? null,
      checkOuts:
        input.checkOuts ??
        (floor ? floor.pickupsRemaining.length + floor.overduePickups.length + floor.leftToday : null),
      medicationsDue: medsDue,
      feedingsDue: null,
      bodyChecksSubmitted: input.bodyChecksSubmittedToday ?? null,
      dogsOnSite
    }
  };
}