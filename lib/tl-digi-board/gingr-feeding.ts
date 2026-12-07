import { TL_GINGR_SYNC_STALE_MS } from "./constants";
import { resolveGingrPartnerApiKey, tlGingrClientConfig } from "./gingr-auth";
import { fetchTlGingrResponse } from "./gingr-http";
import { laServiceDate } from "./medication-windows";

const FEEDING_OUTCOMES = ["pending", "completed", "refused", "partial", "skipped", "not_required"] as const;
type FeedingOutcome = (typeof FEEDING_OUTCOMES)[number];
type FeedingStatus = { label: string; outcome: FeedingOutcome };
export type FeedingContract = {
  statusById: ReadonlyMap<string, FeedingStatus>;
  dateBasis: "timestamp_in_la" | "utc_calendar_date";
};
type FeedingBooking = { reservationId: string; animalId: string; dogName: string };

export type TlFeedingRecord = FeedingBooking & {
  scheduleId: string;
  period: string;
  serviceDate: string;
  outcome: FeedingOutcome | "verification_required";
  statusLabel: string | null;
  editedAt: string | null;
  lastKnownOutcome?: FeedingOutcome;
};

export type TlFeedingSnapshot = {
  verified: boolean;
  checkedAt: string;
  lastSuccessfulSyncAt?: string | null;
  health?: "ok" | "disabled" | "configuration_required" | "source_error" | "verification_required" | "stale";
  rows: TlFeedingRecord[];
};

export function unavailableFeeding(
  checkedAt: string,
  previous: TlFeedingSnapshot | undefined,
  health: Exclude<NonNullable<TlFeedingSnapshot["health"]>, "ok">
): TlFeedingSnapshot {
  return {
    checkedAt, health, verified: false, rows: previous?.rows ?? [],
    lastSuccessfulSyncAt: previous?.lastSuccessfulSyncAt ?? (previous?.verified ? previous.checkedAt : null)
  };
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function sourceId(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : null;
}

function asTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function asOutcome(value: unknown): value is FeedingOutcome {
  return typeof value === "string" && FEEDING_OUTCOMES.some((outcome) => outcome === value);
}

/** Status IDs and the report's date semantics must be confirmed for this Gingr account. */
export function parseFeedingContract(raw: string | undefined): FeedingContract | null {
  if (!raw?.trim()) return null;
  try {
    const value = asObject(JSON.parse(raw));
    const basis = value?.dateBasis;
    if (basis !== "timestamp_in_la" && basis !== "utc_calendar_date") return null;
    const entries = asObject(value?.statuses);
    if (!entries || !Object.keys(entries).length) return null;
    const statuses = new Map<string, FeedingStatus>();
    for (const [id, status] of Object.entries(entries)) {
      const row = asObject(status);
      const label = typeof row?.label === "string" ? row.label.trim() : "";
      if (!sourceId(id) || !asOutcome(row?.outcome) || !label || label.length > 100) return null;
      statuses.set(id, { label, outcome: row.outcome });
    }
    return { dateBasis: basis, statusById: statuses };
  } catch {
    return null;
  }
}

function serviceDateFromReport(date: string, contract: FeedingContract): string {
  return contract.dateBasis === "utc_calendar_date" ? date.slice(0, 10) : laServiceDate(new Date(date));
}

function readSchedules(payload: unknown, animalId: string) {
  const resource = asObject(asObject(payload)?.data);
  const schedules = asObject(resource?.attributes)?.schedules;
  if (!resource || sourceId(resource.id) !== animalId || !Array.isArray(schedules)) {
    throw new Error("Gingr feeding schedule response is unverified.");
  }
  const normalized = new Map<string, string>();
  for (const schedule of schedules) {
    const row = asObject(schedule);
    const id = sourceId(row?.id);
    const time = asObject(row?.feedingSchedule)?.name;
    if (!id || typeof time !== "string" || !time.trim() || normalized.has(id)) {
      throw new Error("Gingr feeding schedule identity is unverified.");
    }
    normalized.set(id, time.trim());
  }
  return normalized;
}

export function feedingRecordKey(row: TlFeedingRecord): string {
  return JSON.stringify([row.reservationId, row.animalId, row.scheduleId, row.serviceDate]);
}

export function reconcileGingrFeeding(
  booking: FeedingBooking,
  schedulePayload: unknown,
  reportPayload: unknown,
  serviceDate: string,
  contract: FeedingContract,
  previous: ReadonlyMap<string, TlFeedingRecord> = new Map()
): TlFeedingRecord[] {
  const schedules = readSchedules(schedulePayload, booking.animalId);
  const report = asObject(reportPayload);
  if (!Array.isArray(report?.data) || asObject(report.links)?.next ||
      Number(asObject(report.meta)?.lastPage ?? 1) > Number(asObject(report.meta)?.currentPage ?? 1)) {
    throw new Error("Gingr feeding administration response is incomplete.");
  }

  const latest = new Map<string, { editedAt: string | null; statusId: string | null; conflict: boolean }>();
  for (const resource of report.data) {
    const row = asObject(asObject(resource)?.attributes);
    const scheduleId = sourceId(row?.feedingScheduleId);
    const date = asTimestamp(row?.date);
    if (!row || sourceId(row.bookingId) !== booking.reservationId || !scheduleId || !date) {
      throw new Error("Gingr feeding administration identity is unverified.");
    }
    if (serviceDateFromReport(date, contract) !== serviceDate) continue;
    const statusId = sourceId(row.feedingReportStatusId);
    const editedAt = asTimestamp(row.lastEditedAt);
    if (row.lastEditedAt != null && !editedAt) throw new Error("Gingr feeding edit timestamp is invalid.");
    const current = latest.get(scheduleId);
    if (!current || (editedAt ?? "") > (current.editedAt ?? "")) {
      latest.set(scheduleId, { statusId, editedAt, conflict: false });
    } else if (editedAt === current.editedAt && statusId !== current.statusId) {
      current.conflict = true;
    }
  }

  return Array.from(schedules, ([scheduleId, period]) => {
    const record = latest.get(scheduleId);
    const status = record?.statusId && !record.conflict ? contract.statusById.get(record.statusId) : undefined;
    const row: TlFeedingRecord = {
      ...booking, scheduleId, period, serviceDate, outcome: status?.outcome ?? "verification_required",
      statusLabel: status?.label ?? null, editedAt: record?.editedAt ?? null
    };
    const old = previous.get(feedingRecordKey(row));
    const lastKnownOutcome = old?.lastKnownOutcome ?? (asOutcome(old?.outcome) ? old.outcome : undefined);
    const older = Boolean(old?.editedAt && (!row.editedAt || row.editedAt < old.editedAt));
    const unorderedChange = Boolean(lastKnownOutcome && row.outcome !== lastKnownOutcome &&
      (!row.editedAt || row.editedAt === old?.editedAt));
    if (older || unorderedChange) {
      // Keep the revision watermark. An unverified or older report cannot reopen a duty.
      return { ...row, outcome: "verification_required", statusLabel: null, editedAt: old?.editedAt ?? null, lastKnownOutcome };
    }
    return { ...row, lastKnownOutcome: status?.outcome };
  });
}

/** This integration stays dormant until Fitdog's provider contract has been verified. */
export async function syncGingrFeeding(
  bookings: FeedingBooking[],
  serviceDate: string,
  checkedAt: string,
  previous?: TlFeedingSnapshot,
  signal?: AbortSignal
): Promise<TlFeedingSnapshot> {
  const contract = parseFeedingContract(process.env.TL_GINGR_FEEDING_CONTRACT);
  if (!contract) return unavailableFeeding(checkedAt, previous, "configuration_required");
  const apiKey = resolveGingrPartnerApiKey();
  const { subdomain } = tlGingrClientConfig();
  if (!apiKey) return unavailableFeeding(checkedAt, previous, "configuration_required");
  const old = new Map(previous?.rows.map((row) => [feedingRecordKey(row), row]));
  const headers = { "X-Api-Key": apiKey, subdomain, Accept: "application/vnd.api+json" };

  async function read(path: string): Promise<unknown> {
    signal?.throwIfAborted();
    const response = await fetchTlGingrResponse(
      "https://api.gingr.io" + path, { headers, signal }, "Gingr feeding report", undefined, "feeding"
    );
    if (!response.ok) throw new Error("Gingr feeding report HTTP " + response.status);
    return response.json();
  }

  const rows: TlFeedingRecord[] = [];
  try {
    // Two requests per booking, with up to three bookings in flight.
    for (let start = 0; start < bookings.length; start += 3) {
      const batch = await Promise.all(bookings.slice(start, start + 3).map(async (booking) => {
        if (!sourceId(booking.animalId) || !sourceId(booking.reservationId)) throw new Error("Invalid Gingr identity.");
        const [schedules, reports] = await Promise.all([
          read("/v1/pets/" + booking.animalId + "/feeding"),
          read("/v1/bookings/" + booking.reservationId + "/feeding-administration-status")
        ]);
        return reconcileGingrFeeding(booking, schedules, reports, serviceDate, contract, old);
      }));
      rows.push(...batch.flat());
    }
  } catch {
    // Preserve the full preceding cohort if permissions, rate limits, or transport fail.
    return unavailableFeeding(checkedAt, previous, "source_error");
  }
  const verified = rows.every((row) => row.outcome !== "verification_required");
  return verified
    ? { checkedAt, verified, rows, health: "ok", lastSuccessfulSyncAt: checkedAt }
    : { ...unavailableFeeding(checkedAt, previous, "verification_required"), rows };
}

export function feedingAllClear(snapshot: TlFeedingSnapshot | undefined): boolean {
  return snapshot?.verified === true &&
    snapshot.rows.every((row) => row.outcome === "completed" || row.outcome === "not_required");
}

export function feedingForActiveDay(snapshot: TlFeedingSnapshot | undefined, now: Date): TlFeedingSnapshot | undefined {
  if (!snapshot) return undefined;
  const checked = new Date(snapshot.checkedAt);
  const day = laServiceDate(now);
  const age = now.getTime() - checked.getTime();
  const verified = snapshot.verified && age >= 0 && age <= TL_GINGR_SYNC_STALE_MS && laServiceDate(checked) === day;
  return { ...snapshot, verified, health: snapshot.verified && !verified ? "stale" : snapshot.health, rows: snapshot.rows.filter((row) => row.serviceDate === day) };
}

export function parseStoredFeedingSnapshot(value: unknown): TlFeedingSnapshot | undefined {
  const snapshot = asObject(value);
  const checkedAt = asTimestamp(snapshot?.checkedAt);
  if (!checkedAt || !Array.isArray(snapshot?.rows)) return undefined;
  const rows: TlFeedingRecord[] = [];
  for (const item of snapshot.rows) {
    const row = asObject(item);
    const reservationId = sourceId(row?.reservationId);
    const animalId = sourceId(row?.animalId);
    const scheduleId = sourceId(row?.scheduleId);
    if (!row || !reservationId || !animalId || !scheduleId || typeof row.dogName !== "string" ||
        typeof row.period !== "string" || typeof row.serviceDate !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.serviceDate) ||
        (row.outcome !== "verification_required" && !asOutcome(row.outcome))) return undefined;
    rows.push({
      reservationId, animalId, scheduleId, dogName: row.dogName, period: row.period, serviceDate: row.serviceDate,
      outcome: row.outcome, statusLabel: typeof row.statusLabel === "string" ? row.statusLabel : null,
      editedAt: asTimestamp(row.editedAt), lastKnownOutcome: asOutcome(row.lastKnownOutcome) ? row.lastKnownOutcome : undefined
    });
  }
  const verified = snapshot.verified === true && rows.every((row) => row.outcome !== "verification_required");
  const health = snapshot.health;
  return {
    verified, checkedAt, rows,
    lastSuccessfulSyncAt: asTimestamp(snapshot.lastSuccessfulSyncAt) ?? (verified ? checkedAt : null),
    health: verified ? "ok" : health === "disabled" || health === "configuration_required" ||
      health === "source_error" || health === "stale" ? health : "verification_required"
  };
}
