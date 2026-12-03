import { ANNOUNCEMENT_MAX_MS, cappedDurationMs, isPermanentOccupancy } from "@/lib/whiteboard/announcement-expiry";
import type { LiveDog } from "@/lib/types";

export const EXPIRED_CHECKIN_STORAGE_KEY = "fitdog-checkin-expired-events";

export function getCheckinDisplayMs() {
  const raw =
    process.env.CHECKIN_DISPLAY_MINUTES ??
    process.env.NEXT_PUBLIC_CHECKIN_DISPLAY_MINUTES;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  const requested = Number.isFinite(parsed) ? parsed * 60_000 : null;
  return cappedDurationMs(requested, ANNOUNCEMENT_MAX_MS.check_in);
}

export function getCheckinDisplayMinutes() {
  return getCheckinDisplayMs() / 60_000;
}

/** Server start only. `updated_at` moves on later writes and must not restart the card. */
export function getCheckinAnchorAt(dog: LiveDog) {
  const anchor = dog.status_started_at ?? null;
  if (!anchor) return null;
  const date = new Date(anchor);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getStableCheckinKey(dog: LiveDog) {
  const anchor = dog.status_started_at ?? dog.updated_at ?? dog.id;
  const reservation = dog.gingr_reservation_id ?? "no-reservation";
  const animal = dog.gingr_animal_id ?? dog.id;
  return `${reservation}::${animal}::${anchor}`;
}

/**
 * Expiry is anchor + at most 180s. A stored `display_until` may shorten that
 * window. A client `firstSeenAt` cannot extend it.
 */
export function getCheckinDisplayUntilAt(dog: LiveDog, _firstSeenAt?: number, _now = new Date()) {
  if (isPermanentOccupancy({ currentStatus: dog.current_status, displayStatus: dog.display_status })) {
    return null;
  }
  const anchor = getCheckinAnchorAt(dog);
  if (!anchor) return null;
  const capMs = anchor.getTime() + getCheckinDisplayMs();
  if (dog.display_until && dog.display_status === "checking_in") {
    const untilMs = new Date(dog.display_until).getTime();
    if (Number.isFinite(untilMs) && untilMs >= anchor.getTime() && untilMs < capMs) {
      return new Date(untilMs);
    }
  }
  return new Date(capMs);
}

export function shouldExpireCheckinDog(dog: LiveDog, now = new Date(), firstSeenAt?: number) {
  if (dog.display_status !== "checking_in") return false;
  if (isPermanentOccupancy({ currentStatus: dog.current_status, displayStatus: dog.display_status })) {
    return false;
  }
  const until = getCheckinDisplayUntilAt(dog, firstSeenAt, now);
  if (!until) return false;
  return now.getTime() >= until.getTime();
}

export function computeCheckinDisplayUntilIso(anchorIso: string) {
  return new Date(new Date(anchorIso).getTime() + getCheckinDisplayMs()).toISOString();
}

export function resolveActiveCheckinDisplayUntil(
  statusStartedAt: string,
  existingUntil: string | null | undefined,
  _now = new Date()
) {
  const computed = computeCheckinDisplayUntilIso(statusStartedAt);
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
