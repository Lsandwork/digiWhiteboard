import { todayInLosAngeles } from "@/lib/gingr-checked-in-dogs";
import { createGingrClient, normalizeGingrReservationList } from "@/lib/integrations/gingr/client";
import { addCalendarDays, mergeRosterSources } from "@/lib/body-checks/roster";
import type { BodyCheckRosterRow } from "@/lib/body-checks/types";

const CACHE_TTL_MS = 45_000;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_PAGES = 8;

type CacheEntry = {
  at: number;
  businessDate: string;
  throughDate: string;
  rows: BodyCheckRosterRow[];
  droppedMissingIdentity: number;
  pages: number;
};

let cache: CacheEntry | null = null;

export type RosterSyncResult = {
  rows: BodyCheckRosterRow[];
  syncedAt: string | null;
  stale: boolean;
  incomplete: boolean;
  error: string | null;
  droppedMissingIdentity: number;
  coverageNote: string;
};

async function postReservations(fields: Record<string, string>): Promise<unknown[]> {
  const client = createGingrClient();
  if (!client.config.apiKey) {
    throw new Error("GINGR_API_KEY is not configured on this environment.");
  }
  const body = new URLSearchParams({
    key: client.config.apiKey,
    location_id: client.config.locationId,
    ...fields
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${client.config.baseUrl}/api/v1/reservations`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8"
      },
      body,
      cache: "no-store",
      signal: controller.signal
    });
    if (response.status === 429) {
      throw new Error("Gingr rate limited the reservations request. Try again shortly.");
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Gingr reservations ${response.status}: ${text.slice(0, 180) || response.statusText}`);
    }
    return normalizeGingrReservationList(await response.json()) as unknown[];
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message))) {
      throw new Error(`Gingr reservations timed out after ${REQUEST_TIMEOUT_MS}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The verified Gingr client uses POST /api/v1/reservations and returns the date-range
 * payload in one response. If a later page is identical to the previous page, paging stops.
 * There is no separate appointments endpoint in this integration; appointment-like
 * services are reservation types (grooming, training, hikes, outings).
 */
/**
 * The live floor and checked-in dog loaders omit `page`. Body Checks does the same:
 * `pullOnce` never sends it. Sending `page` can come back empty on tenants where the
 * reservations API ignores or mishandles that field, which blanks Body Checks while
 * the floor still has dogs.
 */
export function reservationPageFields(fields: Record<string, string>, page: number): Record<string, string> {
  if (page <= 1) {
    const rest = { ...fields };
    delete rest.page;
    return rest;
  }
  return { ...fields, page: String(page) };
}

/** `{ data: { reservations: [...] } }` becomes one nested array. Unwrap that single list. */
export function flattenReservationList(rows: unknown[]): unknown[] {
  if (rows.length === 1 && Array.isArray(rows[0])) return rows[0] as unknown[];
  return rows;
}

/** Stop when a page repeats (the reservations API ignores page) or is empty. A full unique last page means more may exist. */
export function classifyReservationPage(
  page: number,
  batchLength: number,
  signature: string,
  previousSignature: string,
  maxPages = MAX_PAGES
): "append" | "done" | "capped" {
  if (batchLength === 0) return "done";
  if (page > 1 && signature === previousSignature) return "done";
  if (page >= maxPages) return "capped";
  return "append";
}

async function pullOnce(fields: Record<string, string>): Promise<{ rows: unknown[]; pages: number; incomplete: boolean }> {
  const rows = flattenReservationList(await postReservations(fields));
  return { rows, pages: 1, incomplete: false };
}

export async function loadBodyCheckRoster(options?: { businessDate?: string; force?: boolean }): Promise<RosterSyncResult> {
  const businessDate = options?.businessDate || todayInLosAngeles();
  const throughDate = addCalendarDays(businessDate, 7);
  const coverageNote =
    "Roster uses POST /api/v1/reservations the same way the live floor does: checked-in dogs, today's checked-in list, and expected reservations from the selected date through 7 days. None of those requests send page. A dog is checked in only when a reservation has a check-in and no check-out; a check-out today marks the dog as gone home, never as still coming. Photos use the reservation image when Gingr sends one, then the animal-photo proxy. Appointment rows are reservation types such as grooming, training, hikes, and outings.";

  if (!options?.force && cache && cache.businessDate === businessDate && Date.now() - cache.at < CACHE_TTL_MS) {
    return {
      rows: cache.rows,
      syncedAt: new Date(cache.at).toISOString(),
      stale: false,
      incomplete: false,
      error: null,
      droppedMissingIdentity: cache.droppedMissingIdentity,
      coverageNote
    };
  }

  try {
    const [checkedInResult, datedCheckedInResult, rangedResult] = await Promise.allSettled([
      pullOnce({ checked_in: "true" }),
      pullOnce({ checked_in: "true", start_date: businessDate, end_date: businessDate }),
      pullOnce({ checked_in: "false", start_date: businessDate, end_date: throughDate })
    ]);
    const pulls = [checkedInResult, datedCheckedInResult, rangedResult];
    if (pulls.every((result) => result.status === "rejected")) {
      throw checkedInResult.status === "rejected" ? checkedInResult.reason : new Error("Gingr roster request failed.");
    }
    const checkedInRows = [
      ...(checkedInResult.status === "fulfilled" ? checkedInResult.value.rows : []),
      ...(datedCheckedInResult.status === "fulfilled" ? datedCheckedInResult.value.rows : [])
    ];
    const rangedRows = rangedResult.status === "fulfilled" ? rangedResult.value.rows : [];
    const merged = mergeRosterSources(checkedInRows, rangedRows, businessDate);
    const failed = pulls.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed.length > 0) {
      const reason = failed[0].reason instanceof Error ? failed[0].reason.message : "Gingr request failed.";
      return {
        rows: merged.rows,
        syncedAt: new Date().toISOString(),
        stale: false,
        incomplete: true,
        error: `A Gingr roster pull failed (${reason}); showing what Gingr returned.`,
        droppedMissingIdentity: merged.droppedMissingIdentity,
        coverageNote
      };
    }
    const pages = pulls.reduce((total, result) => total + (result.status === "fulfilled" ? result.value.pages : 0), 0);
    cache = {
      at: Date.now(),
      businessDate,
      throughDate,
      rows: merged.rows,
      droppedMissingIdentity: merged.droppedMissingIdentity,
      pages
    };
    return {
      rows: merged.rows,
      syncedAt: new Date(cache.at).toISOString(),
      stale: false,
      incomplete: false,
      error: null,
      droppedMissingIdentity: merged.droppedMissingIdentity,
      coverageNote
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gingr roster request failed.";
    if (cache && cache.businessDate === businessDate) {
      return {
        rows: cache.rows,
        syncedAt: new Date(cache.at).toISOString(),
        stale: true,
        incomplete: true,
        error: message,
        droppedMissingIdentity: cache.droppedMissingIdentity,
        coverageNote
      };
    }
    return {
      rows: [],
      syncedAt: null,
      stale: true,
      incomplete: true,
      error: message,
      droppedMissingIdentity: 0,
      coverageNote
    };
  }
}

export function clearBodyCheckRosterCache() {
  cache = null;
}
