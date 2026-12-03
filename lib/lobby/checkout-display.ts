import { toIsoTimestamp } from "@/lib/board-dog";
import { getCheckoutPromptTimestamp } from "@/lib/checkout-prompt";
import type { LiveDog } from "@/lib/types";
import { ANNOUNCEMENT_MAX_MS, cappedDurationMs } from "@/lib/whiteboard/announcement-expiry";

export function getLobbyCheckoutDisplayMs() {
  const raw = process.env.LOBBY_CHECKOUT_DISPLAY_MINUTES;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  const requested = Number.isFinite(parsed) ? parsed * 60_000 : null;
  return cappedDurationMs(requested, ANNOUNCEMENT_MAX_MS.check_out);
}

export function getLobbyCheckoutDisplayMinutes() {
  return getLobbyCheckoutDisplayMs() / 60_000;
}

export function getLobbyCheckoutAnchorAt(dog: LiveDog) {
  const prompted = toIsoTimestamp(
    getCheckoutPromptTimestamp((dog.raw_payload ?? {}) as Record<string, unknown>)
  );
  const started = toIsoTimestamp(dog.status_started_at);
  const promptedMs = prompted ? new Date(prompted).getTime() : NaN;
  const startedMs = started ? new Date(started).getTime() : NaN;
  // A later basket or delivery timestamp must not move the start forward.
  let chosen = Number.isFinite(startedMs) ? startedMs : null;
  if (Number.isFinite(promptedMs)) chosen = chosen == null ? promptedMs : Math.min(chosen, promptedMs);
  return chosen == null ? null : new Date(chosen);
}

export function getLobbyCheckoutDisplayUntilAt(dog: LiveDog) {
  const anchor = getLobbyCheckoutAnchorAt(dog);
  if (!anchor) return null;
  return new Date(anchor.getTime() + getLobbyCheckoutDisplayMs());
}

export function getLobbyCheckoutDisplayUntilIso(dog: LiveDog) {
  return getLobbyCheckoutDisplayUntilAt(dog)?.toISOString() ?? null;
}

export function shouldExpireLobbyCheckoutDog(dog: LiveDog, now = new Date()) {
  if (dog.display_status !== "checking_out") return true;
  const until = getLobbyCheckoutDisplayUntilAt(dog);
  if (!until) return false;
  return now.getTime() >= until.getTime();
}

export function isLobbyCheckoutDogExpired(
  dog: { display_until?: string | null; status_started_at?: string | null },
  nowMs = Date.now()
) {
  const startMs = dog.status_started_at ? new Date(dog.status_started_at).getTime() : NaN;
  let untilMs: number | null = Number.isFinite(startMs) ? startMs + getLobbyCheckoutDisplayMs() : null;
  if (dog.display_until) {
    const storedMs = new Date(dog.display_until).getTime();
    const storedIsUsable = Number.isFinite(storedMs) && (!Number.isFinite(startMs) || storedMs >= startMs);
    if (storedIsUsable) {
      untilMs = untilMs == null ? storedMs : Math.min(untilMs, storedMs);
    }
  }
  if (untilMs == null) return false;
  return nowMs >= untilMs;
}
