/**
 * Historical Ruffly rows were created through 2026-10-01. A cutoff before this
 * floor is ignored, so those rows cannot become eligible by setting an old timestamp.
 * This does not update any queue row.
 */
export const SCHEDULER_ACTIVATION_FLOOR_ISO = "2026-12-03T00:00:00.000Z";

export type RufflyJobStatus = "pending" | "running" | "completed" | "failed" | "cancelled" | "dead";

export function isValidActivationCutoff(
  cutoff: string | null | undefined,
  floorIso: string = SCHEDULER_ACTIVATION_FLOOR_ISO
): cutoff is string {
  if (!cutoff) return false;
  const cutoffMs = Date.parse(cutoff);
  const floorMs = Date.parse(floorIso);
  return Number.isFinite(cutoffMs) && Number.isFinite(floorMs) && cutoffMs >= floorMs;
}

/**
 * Mirrors scheduler_guard_ruffly_job_transition in migration 121.
 * Stale running rows are never moved back to pending, and pre-cutoff rows
 * are never moved to running or failed.
 */
export function rufflyTransitionAllowed(input: {
  from: RufflyJobStatus;
  to: RufflyJobStatus;
  createdAt: string;
  cutoff: string | null;
}): boolean {
  if (input.from === input.to) return true;
  if (input.from === "running" && input.to === "pending") return false;
  if (input.from === "running" && (input.to === "completed" || input.to === "cancelled" || input.to === "dead")) {
    return true;
  }
  const createdMs = Date.parse(input.createdAt);
  const eligible =
    isValidActivationCutoff(input.cutoff) && Number.isFinite(createdMs) && createdMs >= Date.parse(input.cutoff);
  if (input.to === "running" && (input.from === "pending" || input.from === "failed")) return eligible;
  if (input.from === "running" && input.to === "failed") return eligible;
  return true;
}
