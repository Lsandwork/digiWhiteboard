import { slotKey } from "./catalog";
import { isSchedulerEnabled } from "./flags";
import { schedulerLog } from "./log";
import { retryDelayMs, SCHEDULER_ATTEMPT_TIMEOUT_MS, SCHEDULER_MAX_ATTEMPTS, shouldRetryDispatch } from "./retry";
import { signSchedulerBody } from "./signature";

export type SchedulerBinding = {
  fetch: (input: Request) => Promise<Response>;
};

export type SchedulerTickInput = {
  cronEnabled: string | undefined;
  secret: string | undefined;
  dispatchUrl?: string;
  binding?: SchedulerBinding;
  now: Date;
  fetchImpl?: (input: Request) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  attemptTimeoutMs?: number;
};

export type SchedulerTickResult = {
  dispatched: boolean;
  attempts: number;
  code: "disabled" | "misconfigured" | "ok" | "unauthorized" | "failed" | "exhausted";
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * One signed POST per cron fire. Disabled and misconfigured ticks do not fetch.
 * Retries reuse the same body, so the app's idempotency key does not change.
 */
export async function runSchedulerTick(input: SchedulerTickInput): Promise<SchedulerTickResult> {
  if (!isSchedulerEnabled(input.cronEnabled)) {
    schedulerLog("info", "scheduler_disabled", {});
    return { dispatched: false, attempts: 0, code: "disabled" };
  }

  const secret = input.secret?.trim() ?? "";
  const dispatchUrl = input.dispatchUrl?.trim() ?? "";
  if (!secret || (!input.binding && !dispatchUrl)) {
    schedulerLog("error", "scheduler_misconfigured", {
      hasSecret: Boolean(secret),
      hasTarget: Boolean(input.binding || dispatchUrl)
    });
    return { dispatched: false, attempts: 0, code: "misconfigured" };
  }

  const body = JSON.stringify({ slot: slotKey(input.now) });
  const timestamp = String(Math.floor(input.now.getTime() / 1000));
  const signature = await signSchedulerBody(secret, timestamp, body);
  const sleep = input.sleep ?? defaultSleep;
  const target = dispatchUrl || "https://digiwhiteboard/api/internal/scheduler/dispatch";
  let attempts = 0;

  while (attempts < SCHEDULER_MAX_ATTEMPTS) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.attemptTimeoutMs ?? SCHEDULER_ATTEMPT_TIMEOUT_MS);
    try {
      const request = new Request(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-scheduler-timestamp": timestamp,
          "x-scheduler-signature": signature
        },
        body,
        signal: controller.signal
      });
      const response = input.binding ? await input.binding.fetch(request) : await (input.fetchImpl ?? fetch)(request);
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) {
        schedulerLog("info", "scheduler_dispatch_ok", { attempt: attempts, status: response.status });
        return { dispatched: true, attempts, code: "ok" };
      }
      schedulerLog("error", "scheduler_dispatch_failed", { attempt: attempts, status: response.status });
      if (!shouldRetryDispatch({ status: response.status, attempt: attempts })) {
        const code = response.status === 401 || response.status === 403 ? "unauthorized" : "failed";
        return { dispatched: true, attempts, code: attempts >= SCHEDULER_MAX_ATTEMPTS ? "exhausted" : code };
      }
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
      schedulerLog("error", "scheduler_dispatch_failed", { attempt: attempts, code: timedOut ? "timeout" : "network" });
      if (!shouldRetryDispatch({ status: null, attempt: attempts })) {
        schedulerLog("error", "scheduler_dispatch_exhausted", { attempts });
        return { dispatched: true, attempts, code: "exhausted" };
      }
    } finally {
      clearTimeout(timer);
    }
    const delay = retryDelayMs(attempts);
    if (delay > 0) await sleep(delay);
  }

  schedulerLog("error", "scheduler_dispatch_exhausted", { attempts });
  return { dispatched: true, attempts, code: "exhausted" };
}
