import type { OpsCommandCenterSnapshot } from "@/lib/ops-command-center/snapshot-types";
import { myShiftSnapshotLooksIncomplete } from "@/lib/ops-command-center/snapshot-empty";

export function pacificDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);
}

/** KPIs / team / alerts can render from this snapshot without waiting on TL med await. */
export function myShiftHasRenderableLiveData(snapshot: OpsCommandCenterSnapshot): boolean {
  if (snapshot.pending) return false;
  if ((snapshot.facilityPulse?.dogsOnSite ?? 0) > 0) return true;
  if ((snapshot.facilityPulse?.dogsToday ?? 0) > 0) return true;
  if ((snapshot.carePanels?.atAGlance?.dogsOnSite ?? 0) > 0) return true;
  if ((snapshot.liveFloor?.onSite?.length ?? 0) > 0) return true;
  if ((snapshot.teamOnShift?.length ?? 0) > 0) return true;
  if ((snapshot.shiftSummary?.dogsOnFloor ?? 0) > 0) return true;
  if ((snapshot.carePanels?.allergies?.rows?.length ?? 0) > 0) return true;
  return false;
}

/** True only on first paint with no trustworthy ops payload (not during background refresh). */
export function myShiftShowGlobalSkeleton(snapshot: OpsCommandCenterSnapshot, initialLoading: boolean): boolean {
  return initialLoading && myShiftSnapshotLooksIncomplete(snapshot) && !myShiftHasRenderableLiveData(snapshot);
}

export function myShiftNeedsBackgroundMedicationSync(
  care: OpsCommandCenterSnapshot["carePanels"] | undefined
): boolean {
  const med = care?.medications;
  if (!med) return true;
  const syncAt = med.sync?.lastSyncAt;
  if (!syncAt) {
    return med.source === "unavailable" || med.source === "error";
  }
  const syncDay = pacificDateKey(new Date(syncAt));
  if (syncDay !== pacificDateKey()) return true;
  if (med.message && /over 24 hours/i.test(med.message)) return true;
  return false;
}