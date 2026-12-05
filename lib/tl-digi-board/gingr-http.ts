import { TL_GINGR_FETCH_TIMEOUT_MS } from "./constants";

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message = error instanceof Error ? error.message : String(error);
  return name === "AbortError" || name === "TimeoutError" || /aborted|abort/i.test(message);
}

const retryAfterAt = { medication: 0, feeding: 0 };

export function tlGingrRetryAfterAt(): number {
  return retryAfterAt.medication;
}

function retryAfterTime(value: string | null, now: number): number {
  if (value && /^\d+$/.test(value)) return now + Math.min(Number(value), 86_400) * 1_000;
  const date = Date.parse(value ?? "");
  return Number.isFinite(date) && date > now ? date : now + 60_000;
}

/**
 * TL Digi Board Gingr fetch. Times out so a hung Gingr call cannot block the TV.
 * Never include the request URL in thrown errors — Gingr URLs contain `key=`.
 */
export async function fetchTlGingrResponse(
  url: string,
  init: RequestInit,
  label: string,
  timeoutMs = TL_GINGR_FETCH_TIMEOUT_MS,
  scope: keyof typeof retryAfterAt = "medication"
): Promise<Response> {
  if (retryAfterAt[scope] > Date.now()) {
    throw new Error("Gingr request deferred after rate limiting.");
  }

  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      redirect: "error",
      cache: init.cache ?? "no-store"
    });
    if (response.status === 429) {
      retryAfterAt[scope] = Math.max(retryAfterAt[scope], retryAfterTime(response.headers.get("Retry-After"), Date.now()));
    }
    return response;
  } catch (error) {
    if (isAbortError(error)) {
      throw new Error(`${label} timed out after ${timeoutMs}ms`);
    }
    throw new Error(`${label} failed.`);
  }
}
