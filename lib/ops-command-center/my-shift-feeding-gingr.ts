import "server-only";

import { createGingrClient, unwrapGingrData } from "@/lib/integrations/gingr/client";
import { countGingrFeedingReportLikeRows } from "@/lib/ops-command-center/gingr-feeding-report";
import { parseGingrFeedingInfoPayload } from "@/lib/ops-command-center/gingr-reservation-feeding";
import type { GingrReservationFeedingProfile } from "@/lib/ops-command-center/gingr-reservation-feeding";
import { getTtlCache, setTtlCache } from "@/lib/server-ttl-cache";

const PROBE_CACHE_KEY = "my-shift:gingr-feeding-endpoint-probe";
const PROBE_TTL_MS = 6 * 60 * 60 * 1000;

const FEEDING_ENDPOINT_CANDIDATES = [
  "get_feeding_report_history",
  "get_feeding_info",
  "get_feeding_report"
] as const;

export type GingrFeedingEndpointProbe = {
  name: string;
  httpStatus: number | null;
  available: boolean;
};

export type MyShiftGingrFeedingCapability = {
  probedAt: string;
  reservationId: string | null;
  animalId: string | null;
  endpoints: GingrFeedingEndpointProbe[];
  /** True only when a probe returned parseable per-meal schedule rows. */
  scheduledMealsSupported: boolean;
  parsedMealRows: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function countMealLikeRows(payload: unknown): number {
  const reportRows = countGingrFeedingReportLikeRows(payload);
  if (reportRows > 0) return reportRows;
  const root = asRecord(payload);
  if (!root) return 0;
  const data = root.data ?? root.feedings ?? root.meals ?? root.history;
  if (!Array.isArray(data)) return 0;
  let count = 0;
  for (const item of data) {
    const row = asRecord(item);
    if (!row) continue;
    const hasMeal =
      row.meal_time != null ||
      row.schedule_id != null ||
      row.animal_feeding_schedule_id != null ||
      row.feeding_schedule_id != null ||
      row.portion != null ||
      row.quantity != null;
    if (hasMeal) count += 1;
  }
  return count;
}

async function probeEndpoint(
  baseUrl: string,
  apiKey: string,
  name: string,
  reservationId: string,
  animalId: string
): Promise<{ probe: GingrFeedingEndpointProbe; mealRows: number }> {
  const url = new URL(`${baseUrl}/api/v1/${name}`);
  url.searchParams.set("key", apiKey);
  url.searchParams.set("reservation_id", reservationId);
  url.searchParams.set("animal_id", animalId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal
    });
    const mealRows = response.ok ? countMealLikeRows(await response.json().catch(() => null)) : 0;
    return {
      probe: {
        name: `/api/v1/${name}`,
        httpStatus: response.status,
        available: response.ok && mealRows > 0
      },
      mealRows
    };
  } catch {
    return {
      probe: { name: `/api/v1/${name}`, httpStatus: null, available: false },
      mealRows: 0
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Best-effort read-only probe for Gingr feeding report APIs (parallel to medication report).
 * Never logs API key or full URL.
 */
export async function probeMyShiftGingrFeedingCapability(input: {
  reservationId?: string | null;
  animalId?: string | null;
}): Promise<MyShiftGingrFeedingCapability | null> {
  const reservationId = String(input.reservationId ?? "").trim();
  const animalId = String(input.animalId ?? "").trim();
  if (!reservationId || !animalId) return null;

  const cached = getTtlCache<MyShiftGingrFeedingCapability>(PROBE_CACHE_KEY);
  if (cached?.reservationId === reservationId) return cached;

  const client = createGingrClient();
  if (!client.config.apiKey) return null;

  const endpoints: GingrFeedingEndpointProbe[] = [];
  let parsedMealRows = 0;
  for (const name of FEEDING_ENDPOINT_CANDIDATES) {
    const { probe, mealRows } = await probeEndpoint(
      client.config.baseUrl,
      client.config.apiKey,
      name,
      reservationId,
      animalId
    );
    endpoints.push(probe);
    parsedMealRows = Math.max(parsedMealRows, mealRows);
  }

  const capability: MyShiftGingrFeedingCapability = {
    probedAt: new Date().toISOString(),
    reservationId,
    animalId,
    endpoints,
    scheduledMealsSupported: parsedMealRows > 0,
    parsedMealRows
  };
  setTtlCache(PROBE_CACHE_KEY, capability, PROBE_TTL_MS);
  return capability;
}

const FEEDING_INFO_CACHE_MS = 15 * 60 * 1000;

/** GET /api/v1/get_feeding_info?key=&animal_id= — read-only animal feeding profile. */
export async function fetchGingrFeedingInfoForAnimal(
  animalId: string
): Promise<GingrReservationFeedingProfile | null> {
  const id = animalId.trim();
  if (!id) return null;
  const cacheKey = `my-shift:gingr-feeding-info:${id}`;
  const cached = getTtlCache<GingrReservationFeedingProfile>(cacheKey);
  if (cached) return cached;

  const client = createGingrClient();
  if (!client.config.apiKey) return null;

  const url = new URL(`${client.config.baseUrl}/api/v1/get_feeding_info`);
  url.searchParams.set("key", client.config.apiKey);
  url.searchParams.set("animal_id", id);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) return null;
    const payload = unwrapGingrData(await response.json().catch(() => null));
    const profile = parseGingrFeedingInfoPayload(payload);
    if (profile) setTtlCache(cacheKey, profile, FEEDING_INFO_CACHE_MS);
    return profile;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}