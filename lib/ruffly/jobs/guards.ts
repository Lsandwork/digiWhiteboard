/**
 * Per-type age and send guards for the Ruffly queue.
 *
 * Customer texts use a 48 hour cap. Gingr webhook replay and contact-change
 * jobs do not share that duration: attendance webhooks stay same-shift, and
 * profile edits expire sooner so this worker never reconciles them against
 * live Gingr. A stale running lease may become failed only when the job still
 * passes its own age guard. Nothing here sets running rows back to pending.
 */

export const RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export const RUFFLY_WEBHOOK_PROCESS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const RUFFLY_CONTACT_CHANGE_MAX_AGE_MS = 4 * 60 * 60 * 1000;
/** Source checkout must be under 2 hours old at enqueue time. */
export const RUFFLY_REVIEW_SOURCE_MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const RUFFLY_RUNNING_LEASE_MS = 30 * 60 * 1000;
export const RUFFLY_SEND_TIMEZONE = "America/Los_Angeles";
/** Inclusive 9:00, exclusive 20:00 local. Quiet hours are everything outside that window. */
export const RUFFLY_SEND_WINDOW_START_MINUTES = 9 * 60;
export const RUFFLY_SEND_WINDOW_END_MINUTES = 20 * 60;

export const RUFFLY_CUSTOMER_MESSAGE_JOB_TYPES = new Set([
  "review_request_from_checkout",
  "send_sms",
  "send_email",
  "campaign_send_batch",
  "missed_call_textback"
]);

/** Profile mutations. Expired in this worker; not reconciled against live Gingr. */
export const RUFFLY_CONTACT_CHANGE_WEBHOOK_TYPES = new Set([
  "owner_created",
  "owner_edited",
  "animal_created",
  "animal_edited",
  "reservation_form_edited"
]);

export type RufflyGuardJob = {
  jobType: string;
  createdAt?: unknown;
  lockedAt?: unknown;
  status?: string;
  payload?: Record<string, unknown> | null;
};

export type OpeningDisposition =
  | { kind: "cancel"; reason: "max_age_exceeded" }
  | { kind: "defer"; reason: "quiet_hours"; runAfter: string }
  | { kind: "run" };

export function guardJobFromRow(row: {
  job_type?: unknown;
  created_at?: unknown;
  locked_at?: unknown;
  status?: unknown;
  payload?: unknown;
}): RufflyGuardJob {
  const payload =
    row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : null;
  return {
    jobType: String(row.job_type ?? ""),
    createdAt: row.created_at,
    lockedAt: row.locked_at,
    status: row.status == null ? undefined : String(row.status),
    payload
  };
}

export function parseRufflyTime(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function webhookTypeFromPayload(payload: Record<string, unknown> | null | undefined): string {
  if (!payload) return "";
  const raw = payload.webhookType ?? payload.webhook_type ?? payload.eventType ?? payload.event_type;
  return String(raw ?? "").trim().toLowerCase();
}

export function isContactChangePayload(payload: Record<string, unknown> | null | undefined): boolean {
  return RUFFLY_CONTACT_CHANGE_WEBHOOK_TYPES.has(webhookTypeFromPayload(payload));
}

export function isContactChangeJob(job: { jobType: string; payload?: Record<string, unknown> | null }): boolean {
  return job.jobType === "gingr_webhook_process" && isContactChangePayload(job.payload);
}

export function isCustomerMessageJobType(jobType: string): boolean {
  return RUFFLY_CUSTOMER_MESSAGE_JOB_TYPES.has(jobType);
}

export function maxAgeMsForJob(job: { jobType: string; payload?: Record<string, unknown> | null }): number | null {
  if (job.jobType === "gingr_webhook_process") {
    return isContactChangePayload(job.payload) ? RUFFLY_CONTACT_CHANGE_MAX_AGE_MS : RUFFLY_WEBHOOK_PROCESS_MAX_AGE_MS;
  }
  if (isCustomerMessageJobType(job.jobType)) return RUFFLY_CUSTOMER_MESSAGE_MAX_AGE_MS;
  return null;
}

export function jobAgeAnchorMs(job: { createdAt?: unknown; payload?: Record<string, unknown> | null }): number | null {
  const created = parseRufflyTime(job.createdAt);
  const source = parseRufflyTime(job.payload?.sourceEventAt ?? job.payload?.occurredAt ?? job.payload?.eventCreatedAt);
  const times = [created, source].filter((ms): ms is number => ms != null);
  if (times.length === 0) return null;
  return Math.min(...times);
}

/** True when the job is older than its own type's limit. Missing timestamps fail closed. */
export function isJobPastMaxAge(job: RufflyGuardJob, now = new Date()): boolean {
  const limit = maxAgeMsForJob(job);
  if (limit == null) return false;
  const anchor = jobAgeAnchorMs(job);
  if (anchor == null) return true;
  return now.getTime() - anchor > limit;
}

export function reviewSourceEventMs(sourceEventAt: unknown): number | null {
  return parseRufflyTime(sourceEventAt);
}

/** Enqueue only when the checkout is under 2 hours old. Missing or future timestamps are refused. */
export function isReviewSourceFresh(sourceEventAt: unknown, now = new Date()): boolean {
  const ms = reviewSourceEventMs(sourceEventAt);
  if (ms == null) return false;
  const age = now.getTime() - ms;
  if (age < -60_000) return false;
  return age < RUFFLY_REVIEW_SOURCE_MAX_AGE_MS;
}

export function reviewRequestIdempotencyKey(job: {
  id: string;
  idempotency_key?: string | null;
  payload?: Record<string, unknown> | null;
}): string {
  const existing = typeof job.idempotency_key === "string" ? job.idempotency_key.trim() : "";
  if (existing) return existing;
  const reservationId = job.payload?.reservationId;
  if (typeof reservationId === "string" && reservationId.trim()) return `review_checkout:${reservationId.trim()}`;
  if (typeof reservationId === "number" && Number.isFinite(reservationId)) return `review_checkout:${reservationId}`;
  return `review_job:${job.id}`;
}

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

export function zonedDateTimeParts(now: Date, timeZone = RUFFLY_SEND_TIMEZONE): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  let hour = pick("hour");
  if (hour === 24) hour = 0;
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour,
    minute: pick("minute"),
    second: pick("second")
  };
}

export function zonedMinutes(now: Date, timeZone = RUFFLY_SEND_TIMEZONE): number {
  const parts = zonedDateTimeParts(now, timeZone);
  return parts.hour * 60 + parts.minute;
}

function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = zonedDateTimeParts(instant, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - instant.getTime();
}

/** 9:00 and 20:00 local exist on both sides of US Pacific DST. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = RUFFLY_SEND_TIMEZONE
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset = timeZoneOffsetMs(new Date(utcGuess), timeZone);
  let instant = utcGuess - offset;
  const offsetAtInstant = timeZoneOffsetMs(new Date(instant), timeZone);
  if (offsetAtInstant !== offset) instant = utcGuess - offsetAtInstant;
  return new Date(instant);
}

export function isWithinRufflyCustomerSendWindow(now = new Date()): boolean {
  const minutes = zonedMinutes(now);
  return minutes >= RUFFLY_SEND_WINDOW_START_MINUTES && minutes < RUFFLY_SEND_WINDOW_END_MINUTES;
}

function addCalendarDays(year: number, month: number, day: number, days: number) {
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

export function nextRufflyCustomerSendWindowOpen(now = new Date()): Date {
  if (isWithinRufflyCustomerSendWindow(now)) return new Date(now.getTime());
  const parts = zonedDateTimeParts(now);
  const minutes = parts.hour * 60 + parts.minute;
  if (minutes < RUFFLY_SEND_WINDOW_START_MINUTES) {
    return zonedTimeToUtc(parts.year, parts.month, parts.day, 9, 0);
  }
  const nextDay = addCalendarDays(parts.year, parts.month, parts.day, 1);
  return zonedTimeToUtc(nextDay.year, nextDay.month, nextDay.day, 9, 0);
}

export function openingDisposition(job: RufflyGuardJob, now = new Date()): OpeningDisposition {
  if (isJobPastMaxAge(job, now)) return { kind: "cancel", reason: "max_age_exceeded" };
  if (isCustomerMessageJobType(job.jobType) && !isWithinRufflyCustomerSendWindow(now)) {
    return {
      kind: "defer",
      reason: "quiet_hours",
      runAfter: nextRufflyCustomerSendWindowOpen(now).toISOString()
    };
  }
  return { kind: "run" };
}

/**
 * A running lease over 30 minutes becomes failed only if the job still passes
 * its age guard. Past the age guard it is cancelled. Never pending.
 */
export function staleRunningLeaseDecision(job: RufflyGuardJob, now = new Date()): "cancel" | "fail" | "leave" {
  if (job.status !== "running") return "leave";
  const locked = parseRufflyTime(job.lockedAt);
  if (locked == null) return "leave";
  if (now.getTime() - locked <= RUFFLY_RUNNING_LEASE_MS) return "leave";
  if (isJobPastMaxAge(job, now)) return "cancel";
  return "fail";
}

export function staleRunningLeasePatch(decision: "cancel" | "fail", now = new Date()) {
  const updated_at = now.toISOString();
  if (decision === "cancel") {
    return {
      status: "cancelled" as const,
      last_error: "max_age_exceeded",
      locked_at: null,
      updated_at
    };
  }
  return {
    status: "failed" as const,
    last_error: "running_lease_expired",
    locked_at: null,
    run_after: updated_at,
    updated_at
  };
}

/** One in-flight customer-message job waits until the send window. Not a bulk reset to pending. */
export function quietHoursDeferPatch(runAfter: string, now = new Date()) {
  return {
    status: "failed" as const,
    last_error: "quiet_hours",
    locked_at: null,
    run_after: runAfter,
    updated_at: now.toISOString()
  };
}
