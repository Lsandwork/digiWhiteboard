import type { FloorDog } from "@/lib/ops-command-center/live-floor";
import {
  fetchGingrFeedingReportForBusinessDate,
  fetchGingrFeedingReportHistory,
  type GingrFeedingReportRow
} from "@/lib/ops-command-center/gingr-feeding-report";

export type MyShiftGingrFeedingReportSnapshot = {
  syncedAt: string;
  businessDate: string;
  rowsByReservationId: Record<string, GingrFeedingReportRow>;
  rowsByAnimalId: Record<string, GingrFeedingReportRow>;
  source: "feeding_report" | "feeding_report_history" | "mixed" | null;
  loadedReservations: number;
  error: string | null;
};

function indexRows(rows: GingrFeedingReportRow[]): {
  byReservation: Record<string, GingrFeedingReportRow>;
  byAnimal: Record<string, GingrFeedingReportRow>;
} {
  const byReservation: Record<string, GingrFeedingReportRow> = {};
  const byAnimal: Record<string, GingrFeedingReportRow> = {};
  for (const row of rows) {
    const res = row.reservationId?.trim();
    const animal = row.animalId?.trim();
    if (res && !byReservation[res]) byReservation[res] = row;
    if (animal && !byAnimal[animal]) byAnimal[animal] = row;
  }
  return { byReservation, byAnimal };
}

/**
 * Read-only Feeding Report rows for dogs on the live floor (Gingr remains SoR).
 * Bounded: one day report attempt + capped per-reservation history fallbacks.
 */
export async function loadMyShiftGingrFeedingReportForFloor(
  onSite: FloorDog[],
  businessDate: string,
  options?: { maxReservationHistory?: number }
): Promise<MyShiftGingrFeedingReportSnapshot> {
  const syncedAt = new Date().toISOString();
  const empty: MyShiftGingrFeedingReportSnapshot = {
    syncedAt,
    businessDate,
    rowsByReservationId: {},
    rowsByAnimalId: {},
    source: null,
    loadedReservations: 0,
    error: null
  };

  if (!onSite.length) return empty;

  const maxHistory = options?.maxReservationHistory ?? 8;
  const reservationIds = [...new Set(onSite.map((d) => d.reservationId.trim()).filter(Boolean))];

  try {
    const dayRows = await fetchGingrFeedingReportForBusinessDate(businessDate);
    const merged = [...dayRows];
    const { byReservation: dayByRes, byAnimal: dayByAnimal } = indexRows(dayRows);

    const missing = reservationIds.filter((id) => !dayByRes[id]).slice(0, maxHistory);
    let historyCount = 0;
    for (const reservationId of missing) {
      const historyRows = await fetchGingrFeedingReportHistory(reservationId);
      historyCount += 1;
      for (const row of historyRows) {
        merged.push({ ...row, reservationId: row.reservationId ?? reservationId });
      }
    }

    const { byReservation, byAnimal } = indexRows(merged);
    const source: MyShiftGingrFeedingReportSnapshot["source"] =
      dayRows.length && historyCount
        ? "mixed"
        : dayRows.length
          ? "feeding_report"
          : historyCount
            ? "feeding_report_history"
            : null;

    return {
      syncedAt,
      businessDate,
      rowsByReservationId: { ...dayByRes, ...byReservation },
      rowsByAnimalId: { ...dayByAnimal, ...byAnimal },
      source,
      loadedReservations: historyCount,
      error: null
    };
  } catch (error) {
    return {
      ...empty,
      error: error instanceof Error ? error.message : "feeding_report_load_failed"
    };
  }
}

export function resolveFeedingReportRowForDog(
  dog: FloorDog,
  snapshot: MyShiftGingrFeedingReportSnapshot | null | undefined
): GingrFeedingReportRow | null {
  if (!snapshot) return null;
  return (
    snapshot.rowsByReservationId[dog.reservationId] ??
    snapshot.rowsByAnimalId[dog.animalId] ??
    null
  );
}