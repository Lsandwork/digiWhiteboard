import type { LiveDog } from "@/lib/types";
import { getCheckoutPromptKey } from "@/lib/checkout-prompt";
import { ANNOUNCEMENT_MAX_MS, cappedDurationMs, isPermanentOccupancy } from "@/lib/whiteboard/announcement-expiry";

export const CHECKOUT_ALERT_MS = 20 * 1000;
export const CHECKOUT_REMINDER_INTERVAL_MS = 60 * 1000;
export const CHECKOUT_REMINDER_DURATION_MS = 2500;
export const EXPIRED_CHECKOUT_STORAGE_KEY = "fitdog-checkout-expired-events";

export function getCheckoutDisplayMs() {
  const raw =
    process.env.CHECKOUT_DISPLAY_MINUTES ??
    process.env.NEXT_PUBLIC_CHECKOUT_DISPLAY_MINUTES;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  const requested = Number.isFinite(parsed) ? parsed * 60_000 : null;
  return cappedDurationMs(requested, ANNOUNCEMENT_MAX_MS.check_out);
}

export function getCheckoutDisplayMinutes() {
  return getCheckoutDisplayMs() / 60_000;
}

/** Server start only. Later `updated_at` values must not extend the card. */
export function getCheckoutAnchorAt(dog: LiveDog) {
  const anchor = dog.status_started_at ?? null;
  if (!anchor) return null;
  const date = new Date(anchor);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getStableCheckoutKey(dog: LiveDog) {
  const promptKey = getCheckoutPromptKey(dog);
  if (promptKey) return promptKey;

  const anchor = dog.status_started_at ?? dog.updated_at ?? dog.id;
  const reservation = dog.gingr_reservation_id ?? "no-reservation";
  const animal = dog.gingr_animal_id ?? dog.id;
  return `${reservation}::${animal}::${anchor}`;
}

/**
 * Expiry is anchor + at most 180s. A stored `display_until` may shorten that
 * window. A client `firstSeenAt` cannot extend it.
 */
export function getCheckoutDisplayUntilAt(dog: LiveDog, _firstSeenAt?: number, _now = new Date()) {
  if (isPermanentOccupancy({ currentStatus: dog.current_status, displayStatus: dog.display_status })) {
    return null;
  }
  const anchor = getCheckoutAnchorAt(dog);
  if (!anchor) return null;
  const capMs = anchor.getTime() + getCheckoutDisplayMs();
  if (dog.display_until && dog.display_status === "checking_out") {
    const untilMs = new Date(dog.display_until).getTime();
    if (Number.isFinite(untilMs) && untilMs >= anchor.getTime() && untilMs < capMs) {
      return new Date(untilMs);
    }
  }
  return new Date(capMs);
}

export function shouldExpireCheckoutDog(dog: LiveDog, now = new Date(), firstSeenAt?: number) {
  if (dog.display_status !== "checking_out") return false;
  if (isPermanentOccupancy({ currentStatus: dog.current_status, displayStatus: dog.display_status })) {
    return false;
  }
  const until = getCheckoutDisplayUntilAt(dog, firstSeenAt, now);
  if (!until) return false;
  return now.getTime() >= until.getTime();
}

export function computeCheckoutDisplayUntilIso(anchorIso: string) {
  return new Date(new Date(anchorIso).getTime() + getCheckoutDisplayMs()).toISOString();
}

export function resolveActiveCheckoutDisplayUntil(
  statusStartedAt: string,
  existingUntil: string | null | undefined,
  _now = new Date()
) {
  const computed = computeCheckoutDisplayUntilIso(statusStartedAt);
  const computedMs = new Date(computed).getTime();
  const anchorMs = new Date(statusStartedAt).getTime();
  if (existingUntil) {
    const existingMs = new Date(existingUntil).getTime();
    if (Number.isFinite(existingMs) && existingMs >= anchorMs && existingMs < computedMs) {
      return existingUntil;
    }
  }
  return computed;
}
