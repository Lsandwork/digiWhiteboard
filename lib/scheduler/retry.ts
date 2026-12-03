export const SCHEDULER_MAX_ATTEMPTS = 3;
export const SCHEDULER_ATTEMPT_TIMEOUT_MS = 35_000;
export const SCHEDULER_JOB_TIMEOUT_MS = 8_000;
export const SCHEDULER_LOCK_DEADLINE_MS = 90_000;
export const SCHEDULER_RETRY_BASE_MS = 250;
export const SCHEDULER_RETRY_CAP_MS = 1_000;

/** Delay after a failed attempt. Attempt 1 waits 250ms, attempt 2 waits 500ms. */
export function retryDelayMs(failedAttempt: number): number {
  if (failedAttempt < 1 || failedAttempt >= SCHEDULER_MAX_ATTEMPTS) return 0;
  return Math.min(SCHEDULER_RETRY_BASE_MS * 2 ** (failedAttempt - 1), SCHEDULER_RETRY_CAP_MS);
}

/**
 * Retry network failures, timeouts, and 408/429/5xx.
 * Do not retry a successful response or an authentication rejection.
 */
export function shouldRetryDispatch(input: { status: number | null; attempt: number }): boolean {
  if (input.attempt >= SCHEDULER_MAX_ATTEMPTS) return false;
  if (input.status != null && input.status >= 200 && input.status < 300) return false;
  if (input.status === 401 || input.status === 403) return false;
  if (
    input.status != null &&
    input.status >= 400 &&
    input.status < 500 &&
    input.status !== 408 &&
    input.status !== 429
  ) {
    return false;
  }
  return true;
}
