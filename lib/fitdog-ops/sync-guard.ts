/** Do not hammer Fitdog after a credential rejection, and do not leave killed runs "running". */
export const FITDOG_AUTH_FAILURE_BACKOFF_MS = 6 * 60 * 60 * 1000;
export const FITDOG_STALE_RUNNING_MS = 15 * 60 * 1000;

export function isFitdogAuthFailureMessage(message: string | null | undefined) {
  return /OAuth failed \(403\)/.test(message || "");
}

export function shouldBackoffFitdogSync(input: {
  status: string | null | undefined;
  message: string | null | undefined;
  finishedAt: string | null | undefined;
  now: number;
}) {
  if (input.status !== "failed" && input.status !== "skipped" && input.status !== "interrupted") return false;
  if (!isFitdogAuthFailureMessage(input.message)) return false;
  const finished = input.finishedAt ? new Date(input.finishedAt).getTime() : Number.NaN;
  if (!Number.isFinite(finished)) return false;
  return input.now - finished < FITDOG_AUTH_FAILURE_BACKOFF_MS;
}

export type FitdogCronMode = "incremental" | "backfill" | "reconciliation";

/**
 * Never promote a cron tick into a historical backfill.
 * Backfill is explicit (`?mode=backfill`) so a missing timestamp cannot replay payments.
 */
export function selectFitdogCronMode(modeParam: string | null, hourUtc: number): FitdogCronMode {
  if (modeParam === "backfill" || modeParam === "reconciliation") return modeParam;
  if (hourUtc === 10) return "reconciliation";
  return "incremental";
}
