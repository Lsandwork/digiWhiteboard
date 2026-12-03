/**
 * Server-authoritative announcement windows.
 *
 * The clock starts at the server timestamp recorded when the announcement
 * began (`status_started_at` or `pushed_at`). A display refresh, reconnect,
 * or reopen must pass that same timestamp. It must not pass "now" or the
 * moment the browser first painted the card.
 *
 * Dogs that are simply on site are occupancy. They are not announcements
 * and this clock does not hide them.
 */

export const ANNOUNCEMENT_MAX_MS = {
  check_in: 180_000,
  check_out: 180_000,
  dog_rotation: 120_000,
  instructional_check_in: 120_000
} as const;

export type AnnouncementKind = keyof typeof ANNOUNCEMENT_MAX_MS;

const ROTATION_SOURCES = new Set(["fighter_rotation", "dog_rotation"]);
const INSTRUCTIONAL_SOURCES = new Set(["instructional_check_in"]);

export function cappedDurationMs(requestedMs: number | null | undefined, maxMs: number) {
  if (requestedMs == null || !Number.isFinite(requestedMs) || requestedMs <= 0) return maxMs;
  return Math.min(requestedMs, maxMs);
}

export function announcementExpiresAt(startedAt: string, kind: AnnouncementKind) {
  const startMs = new Date(startedAt).getTime();
  if (!Number.isFinite(startMs)) return null;
  return new Date(startMs + ANNOUNCEMENT_MAX_MS[kind]).toISOString();
}

export function isAnnouncementExpired(startedAt: string, kind: AnnouncementKind, now = new Date()) {
  const expiresAt = announcementExpiresAt(startedAt, kind);
  if (!expiresAt) return false;
  return now.getTime() >= new Date(expiresAt).getTime();
}

/** Checked-in dogs stay on site after the arrival card has ended. */
export function isPermanentOccupancy(input: {
  currentStatus?: string | null;
  displayStatus?: string | null;
}) {
  const display = input.displayStatus ?? "";
  if (display === "checking_in" || display === "checking_out") return false;
  const current = String(input.currentStatus ?? "").trim().toLowerCase();
  return current === "checked_in" || current === "on_site" || current === "in_house";
}

export function noticeAnnouncementKind(input: { source?: string | null; title?: string | null }) {
  const source = String(input.source ?? "").trim().toLowerCase();
  const title = String(input.title ?? "").trim().toLowerCase();
  if (ROTATION_SOURCES.has(source) || title === "fighter / rotations" || title.includes("dog rotation")) {
    return "dog_rotation" as const;
  }
  if (
    INSTRUCTIONAL_SOURCES.has(source) ||
    title === "instructional check-in" ||
    title.startsWith("instructional check-in")
  ) {
    return "instructional_check_in" as const;
  }
  return null;
}

/**
 * Shorten a notice to the kind's max. Never move the start forward and never
 * return an expiry later than start + max.
 */
export function capNoticeWindow(input: {
  source?: string | null;
  title?: string | null;
  startedAt: string;
  expiresAt?: string | null;
}) {
  const kind = noticeAnnouncementKind(input);
  if (!kind) return null;
  const capped = announcementExpiresAt(input.startedAt, kind);
  if (!capped) return null;
  const capMs = new Date(capped).getTime();
  const requestedMs = input.expiresAt ? new Date(input.expiresAt).getTime() : NaN;
  const expiresAt =
    Number.isFinite(requestedMs) && requestedMs < capMs ? new Date(requestedMs).toISOString() : capped;
  return {
    kind,
    expiresAt,
    durationMinutes: ANNOUNCEMENT_MAX_MS[kind] / 60_000
  };
}
