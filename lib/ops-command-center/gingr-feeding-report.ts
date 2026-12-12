import { createGingrClient } from "@/lib/integrations/gingr/client";
import { canCallGingrEndpoint, markGingrEndpointCalled } from "@/lib/gingr-request-guard";

/** One row aligned with Gingr Feeding Report columns (read-only; not completion state). */
export type GingrFeedingReportRow = {
  reservationId: string | null;
  animalId: string | null;
  animalName: string | null;
  feedingType: string | null;
  units: string | null;
  amount: string | null;
  schedule: string | null;
  instructions: string | null;
  ownerProvidingFood: boolean | null;
  periods: GingrFeedingReportPeriods;
  source: "feeding_report" | "feeding_report_history";
};

export type GingrFeedingReportPeriodSlot = {
  /** Period is on today's schedule (AM/Lunch/PM/Night column present). */
  scheduled: boolean;
  /** Cell text when Gingr stores portion/notes per period — never mapped to "fed". */
  detail: string | null;
};

export type GingrFeedingReportPeriods = {
  am: GingrFeedingReportPeriodSlot;
  lunch: GingrFeedingReportPeriodSlot;
  pm: GingrFeedingReportPeriodSlot;
  night: GingrFeedingReportPeriodSlot;
};

const EMPTY_PERIODS: GingrFeedingReportPeriods = {
  am: { scheduled: false, detail: null },
  lunch: { scheduled: false, detail: null },
  pm: { scheduled: false, detail: null },
  night: { scheduled: false, detail: null }
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readString(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function readBool(value: unknown): boolean | null {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return value;
  const s = String(value).toLowerCase().trim();
  if (["1", "true", "yes", "y", "on", "x"].includes(s)) return true;
  if (["0", "false", "no", "n", "off"].includes(s)) return false;
  return null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = readString(record[key]);
    if (v) return v;
  }
  return null;
}

/** Interpret Feeding Report period cells as schedule slots, not administration status. */
export function parseGingrFeedingReportPeriodCell(value: unknown): GingrFeedingReportPeriodSlot {
  if (value == null || value === "") {
    return { scheduled: false, detail: null };
  }
  if (typeof value === "boolean") {
    return { scheduled: value, detail: null };
  }
  if (typeof value === "number") {
    if (value === 0) return { scheduled: false, detail: null };
    return { scheduled: true, detail: String(value) };
  }
  const text = String(value).trim();
  if (!text) return { scheduled: false, detail: null };
  const lower = text.toLowerCase();
  if (["0", "false", "no", "n/a", "na", "-", "—"].includes(lower)) {
    return { scheduled: false, detail: null };
  }
  const bool = readBool(text);
  if (bool === false) return { scheduled: false, detail: null };
  if (bool === true && text.length <= 2) return { scheduled: true, detail: null };
  return { scheduled: true, detail: text };
}

function parsePeriods(record: Record<string, unknown>): GingrFeedingReportPeriods {
  return {
    am: parseGingrFeedingReportPeriodCell(
      record.am ?? record.AM ?? record.breakfast ?? record.feeding_am ?? record.morning
    ),
    lunch: parseGingrFeedingReportPeriodCell(record.lunch ?? record.Lunch ?? record.midday ?? record.noon),
    pm: parseGingrFeedingReportPeriodCell(
      record.pm ?? record.PM ?? record.dinner ?? record.feeding_pm ?? record.evening
    ),
    night: parseGingrFeedingReportPeriodCell(record.night ?? record.Night ?? record.nite ?? record.late)
  };
}

function parseFeedingReportRecord(
  record: Record<string, unknown>,
  source: GingrFeedingReportRow["source"]
): GingrFeedingReportRow | null {
  const animalName =
    firstString(record, [
      "animal",
      "animal_name",
      "a_name",
      "a_first",
      "pet_name",
      "name"
    ]) ?? null;
  const animalId =
    readString(record.animal_id) ?? readString(record.animalId) ?? readString(record.id_animal) ?? null;
  const reservationId =
    readString(record.reservation_id) ?? readString(record.reservationId) ?? readString(record.id_reservation) ?? null;

  const feedingType = firstString(record, ["type", "feeding_type", "food_type", "Type"]);
  const units = firstString(record, ["units", "unit", "feeding_unit", "Units"]);
  const amount = firstString(record, ["amount", "feeding_amount", "amount_of_food", "Amount"]);
  const schedule = firstString(record, ["schedule", "feeding_schedule", "Schedule"]);
  const instructions = firstString(record, [
    "instructions",
    "feeding_instructions",
    "instruction",
    "Instructions"
  ]);
  const ownerProvidingFood =
    readBool(record.owner_providing_food) ??
    readBool(record.owner_providing) ??
    readBool(record.owner_food) ??
    readBool(record["Owner Providing Food"]);

  const periods = parsePeriods(record);

  const hasPeriod =
    periods.am.scheduled || periods.lunch.scheduled || periods.pm.scheduled || periods.night.scheduled;
  const hasMeta =
    animalName ||
    animalId ||
    feedingType ||
    units ||
    amount ||
    schedule ||
    instructions ||
    ownerProvidingFood != null;

  if (!hasPeriod && !hasMeta) return null;

  return {
    reservationId,
    animalId,
    animalName,
    feedingType,
    units,
    amount,
    schedule,
    instructions,
    ownerProvidingFood,
    periods,
    source
  };
}

function collectRowArrays(payload: unknown): unknown[] {
  const root = asRecord(payload);
  if (!root) return [];
  const candidates = [
    root.data,
    root.feedings,
    root.feeding_report,
    root.report,
    root.rows,
    root.history,
    root.animals
  ];
  const out: unknown[] = [];
  for (const c of candidates) {
    if (Array.isArray(c)) out.push(...c);
    const nested = asRecord(c);
    if (nested) {
      for (const key of ["data", "feedings", "rows", "history"]) {
        if (Array.isArray(nested[key])) out.push(...(nested[key] as unknown[]));
      }
    }
  }
  if (!out.length && Array.isArray(payload)) return payload;
  return out;
}

/** Parse Partner API payloads that mirror reports.gingrapp.com Feeding Report grid. */
export function parseGingrFeedingReportPayload(
  payload: unknown,
  source: GingrFeedingReportRow["source"]
): GingrFeedingReportRow[] {
  const single = asRecord(payload);
  if (single && !collectRowArrays(payload).length) {
    const one = parseFeedingReportRecord(single, source);
    return one ? [one] : [];
  }
  const rows: GingrFeedingReportRow[] = [];
  for (const item of collectRowArrays(payload)) {
    const rec = asRecord(item);
    if (!rec) continue;
    const parsed = parseFeedingReportRecord(rec, source);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

export function countGingrFeedingReportLikeRows(payload: unknown): number {
  const history = parseGingrFeedingReportPayload(payload, "feeding_report_history").length;
  const report = parseGingrFeedingReportPayload(payload, "feeding_report").length;
  return Math.max(history, report);
}

export function rowHasScheduledFeeding(row: GingrFeedingReportRow): boolean {
  if (row.schedule?.trim()) return true;
  const p = row.periods;
  return p.am.scheduled || p.lunch.scheduled || p.pm.scheduled || p.night.scheduled;
}

export function formatGingrFeedingReportMealLabel(row: GingrFeedingReportRow): string {
  if (row.schedule?.trim()) return row.schedule.trim();
  const labels: string[] = [];
  if (row.periods.am.scheduled) labels.push(row.periods.am.detail ? `AM (${row.periods.am.detail})` : "AM");
  if (row.periods.lunch.scheduled) {
    labels.push(row.periods.lunch.detail ? `Lunch (${row.periods.lunch.detail})` : "Lunch");
  }
  if (row.periods.pm.scheduled) labels.push(row.periods.pm.detail ? `PM (${row.periods.pm.detail})` : "PM");
  if (row.periods.night.scheduled) {
    labels.push(row.periods.night.detail ? `Night (${row.periods.night.detail})` : "Night");
  }
  if (labels.length) return `Scheduled · ${labels.join(" · ")}`;
  return "Feeding schedule on file";
}

export function formatGingrFeedingReportDetail(row: GingrFeedingReportRow): string {
  const parts: string[] = [];
  if (row.feedingType) parts.push(`Type: ${row.feedingType}`);
  if (row.amount || row.units) {
    const qty = [row.amount, row.units].filter(Boolean).join(" ");
    if (qty) parts.push(qty);
  }
  if (row.instructions) parts.push(row.instructions);
  if (row.ownerProvidingFood === true) parts.push("Owner providing food");
  if (row.ownerProvidingFood === false) parts.push("Facility food");
  return parts.join(" · ").slice(0, 360);
}

async function gingrGetJson(path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: unknown }> {
  const client = createGingrClient();
  if (!client.config.apiKey) {
    return { ok: false, status: 0, json: null };
  }
  const url = new URL(`${client.config.baseUrl}/api/v1/${path}`);
  url.searchParams.set("key", client.config.apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_500);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal
    });
    const json = response.ok ? await response.json().catch(() => null) : null;
    return { ok: response.ok, status: response.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Undocumented sibling of get_medication_report_history — Feeding Report grid per reservation.
 */
export async function fetchGingrFeedingReportHistory(reservationId: string): Promise<GingrFeedingReportRow[]> {
  const id = String(reservationId ?? "").trim();
  if (!id) return [];

  if (!canCallGingrEndpoint("feeding_report_history")) {
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  markGingrEndpointCalled("feeding_report_history");

  const { ok, json } = await gingrGetJson("get_feeding_report_history", {
    reservation_id: id
  });
  if (!ok || json == null) return [];
  return parseGingrFeedingReportPayload(json, "feeding_report_history").map((row) => ({
    ...row,
    reservationId: row.reservationId ?? id
  }));
}

const DAY_PARAM_SETS = (date: string): Record<string, string>[] => [
  { timestamp: date },
  { date },
  { start_date: date, end_date: date },
  { business_date: date }
];

/** Best-effort day-wide Feeding Report export (same grid as reports.gingrapp.com). */
export async function fetchGingrFeedingReportForBusinessDate(businessDate: string): Promise<GingrFeedingReportRow[]> {
  const date = businessDate.trim();
  if (!date) return [];

  if (!canCallGingrEndpoint("feeding_report")) {
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  markGingrEndpointCalled("feeding_report");

  for (const params of DAY_PARAM_SETS(date)) {
    const { ok, json } = await gingrGetJson("get_feeding_report", params);
    if (!ok || json == null) continue;
    const rows = parseGingrFeedingReportPayload(json, "feeding_report");
    if (rows.length) return rows;
  }
  return [];
}

export function emptyGingrFeedingReportPeriods(): GingrFeedingReportPeriods {
  return { ...EMPTY_PERIODS };
}