export type BrowserBudgetState = {
  day: string;
  launches: number;
  lastStartedAt: number;
  active: Array<{ id: string; startedAt: number }>;
};

export type BrowserBudgetDecision =
  | { allowed: true; state: BrowserBudgetState }
  | { allowed: false; state: BrowserBudgetState; reason: "daily-limit" | "concurrency-limit" | "launch-rate-limit" };

export const FITDOG_BROWSER_MAX_DAILY_LAUNCHES = 9;
export const FITDOG_BROWSER_MAX_CONCURRENT_LAUNCHES = 3;
export const FITDOG_BROWSER_MIN_LAUNCH_INTERVAL_MS = 20_000;
export const FITDOG_BROWSER_ACTIVE_LEASE_MS = 60_000;

export function reserveFitdogBrowserSession(
  previous: BrowserBudgetState | undefined,
  input: { now: number; id: string; maxDailyLaunches?: number; maxConcurrentLaunches?: number }
): BrowserBudgetDecision {
  const maxDailyLaunches = input.maxDailyLaunches ?? FITDOG_BROWSER_MAX_DAILY_LAUNCHES;
  const maxConcurrentLaunches = input.maxConcurrentLaunches ?? FITDOG_BROWSER_MAX_CONCURRENT_LAUNCHES;
  if (!Number.isSafeInteger(maxDailyLaunches) || maxDailyLaunches < 1 || maxDailyLaunches > FITDOG_BROWSER_MAX_DAILY_LAUNCHES) {
    throw new Error("Invalid Fitdog Browser Run daily launch limit.");
  }
  if (!Number.isSafeInteger(maxConcurrentLaunches) || maxConcurrentLaunches < 1 || maxConcurrentLaunches > FITDOG_BROWSER_MAX_CONCURRENT_LAUNCHES) {
    throw new Error("Invalid Fitdog Browser Run concurrent launch limit.");
  }
  const day = new Date(input.now).toISOString().slice(0, 10);
  const current = previous?.day === day ? previous : { day, launches: 0, lastStartedAt: 0, active: [] };
  const active = current.active.filter((session) => input.now - session.startedAt < FITDOG_BROWSER_ACTIVE_LEASE_MS);
  const state = { ...current, active };
  if (state.launches >= maxDailyLaunches) return { allowed: false, state, reason: "daily-limit" };
  if (active.length >= maxConcurrentLaunches) return { allowed: false, state, reason: "concurrency-limit" };
  if (state.lastStartedAt > 0 && input.now - state.lastStartedAt < FITDOG_BROWSER_MIN_LAUNCH_INTERVAL_MS) {
    return { allowed: false, state, reason: "launch-rate-limit" };
  }
  return { allowed: true, state: { ...state, launches: state.launches + 1, lastStartedAt: input.now, active: [...active, { id: input.id, startedAt: input.now }] } };
}

export function releaseFitdogBrowserSession(state: BrowserBudgetState, id: string, now: number): BrowserBudgetState {
  const day = new Date(now).toISOString().slice(0, 10);
  if (state.day !== day) return { day, launches: 0, lastStartedAt: 0, active: [] };
  return { ...state, active: state.active.filter((session) => session.id !== id) };
}
