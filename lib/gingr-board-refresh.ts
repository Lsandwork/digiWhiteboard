import { fetchGingrBackOfHouse } from "@/lib/gingr-board-sync";
import { canCallGingrEndpoint, setCachedBackOfHouseBoard } from "@/lib/gingr-request-guard";
import { recordGingrBackOfHouseHeartbeat } from "@/lib/gingr-sync-heartbeat";

/**
 * Background refresh of the cached Gingr back-of-house board.
 *
 * Checkout polls answer from Supabase plus this cache. On Cloudflare each
 * isolate used to keep its own 2s gate, so several warm isolates each called
 * Gingr. The Cache API marker is shared by isolates in the same colo and is
 * not a public HTTP cache. Dog records never go on a customer-facing response
 * from this module.
 */
const BOARD_REFRESH_INTERVAL_MS = Number(process.env.GINGR_BASKET_REFRESH_MS ?? 2000);
/** Unrouted Cache API keys. Not customer responses and not a public CDN entry. */
export const GINGR_SHARED_BOARD_CACHE_URL = "https://ruffops.internal/cache/gingr-back-of-house";
const GINGR_SHARED_CLAIM_URL = "https://ruffops.internal/cache/gingr-back-of-house-claim";

type GingrBoard = Awaited<ReturnType<typeof fetchGingrBackOfHouse>>;

type SharedGingrBoard = {
  checking_in: GingrBoard["checking_in"];
  checking_out: GingrBoard["checking_out"];
  source: GingrBoard["source"];
  cachedAt: number;
};

type CacheLike = {
  match: (request: Request | string) => Promise<Response | undefined>;
  put: (request: Request | string, response: Response) => Promise<void>;
};

let lastBoardRefreshAt = 0;
let boardRefreshInFlight: Promise<void> | null = null;
let cacheOverride: CacheLike | null | undefined;

export function getGingrBoardRefreshIntervalMs() {
  return BOARD_REFRESH_INTERVAL_MS;
}

/** Test hook. Pass null to force the in-memory gate only. */
export function __setGingrBoardRefreshCacheForTests(cache: CacheLike | null | undefined) {
  cacheOverride = cache;
}

export function __resetGingrBoardRefreshForTests(options?: { keepCache?: boolean }) {
  lastBoardRefreshAt = 0;
  boardRefreshInFlight = null;
  if (!options?.keepCache) cacheOverride = undefined;
}

function refreshCache(): CacheLike | null {
  if (cacheOverride !== undefined) return cacheOverride;
  try {
    const cachesGlobal = (globalThis as { caches?: { default?: CacheLike } }).caches;
    return cachesGlobal?.default ?? null;
  } catch {
    return null;
  }
}

function isSharedBoardFresh(board: SharedGingrBoard | null, now: number) {
  if (!board || !Number.isFinite(board.cachedAt)) return false;
  return now - board.cachedAt < BOARD_REFRESH_INTERVAL_MS;
}

async function readCacheJson<T>(url: string): Promise<T | null> {
  const cache = refreshCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(url);
    if (!hit) return null;
    return (await hit.json()) as T;
  } catch {
    return null;
  }
}

async function writeCacheJson(url: string, body: unknown) {
  const cache = refreshCache();
  if (!cache) return;
  try {
    const maxAgeSeconds = Math.max(1, Math.ceil(BOARD_REFRESH_INTERVAL_MS / 1000));
    await cache.put(
      url,
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Cache-Control": `max-age=${maxAgeSeconds}` }
      })
    );
  } catch {
    // Isolate-local gate still applies when the colo cache is unavailable.
  }
}

async function readSharedGingrBoard(): Promise<SharedGingrBoard | null> {
  const body = await readCacheJson<SharedGingrBoard>(GINGR_SHARED_BOARD_CACHE_URL);
  if (!body || !Array.isArray(body.checking_in) || !Array.isArray(body.checking_out)) return null;
  return body;
}

async function claimIsFresh(now: number) {
  const claim = await readCacheJson<{ cachedAt?: number }>(GINGR_SHARED_CLAIM_URL);
  return Boolean(claim && Number.isFinite(claim.cachedAt) && now - Number(claim.cachedAt) < BOARD_REFRESH_INTERVAL_MS);
}

function rememberBoard(board: Pick<SharedGingrBoard, "checking_in" | "checking_out" | "source">) {
  if (board.source !== "gingr_back_of_house") return;
  setCachedBackOfHouseBoard({
    checking_in: board.checking_in,
    checking_out: board.checking_out,
    source: "gingr_back_of_house"
  });
}

export async function refreshGingrBoardCache(now = Date.now()) {
  if (boardRefreshInFlight) return { refreshed: false, reason: "in_flight" as const };
  if (now - lastBoardRefreshAt < BOARD_REFRESH_INTERVAL_MS) {
    return { refreshed: false, reason: "interval" as const };
  }

  const shared = await readSharedGingrBoard();
  if (isSharedBoardFresh(shared, now)) {
    lastBoardRefreshAt = now;
    if (shared) rememberBoard(shared);
    return { refreshed: false, reason: "shared" as const };
  }

  if (await claimIsFresh(now)) {
    lastBoardRefreshAt = now;
    return { refreshed: false, reason: "shared" as const };
  }

  if (!canCallGingrEndpoint("back_of_house", now)) {
    return { refreshed: false, reason: "cooldown" as const };
  }

  lastBoardRefreshAt = now;
  // Claim carries only a timestamp so a cold isolate cannot publish an empty dog list.
  await writeCacheJson(GINGR_SHARED_CLAIM_URL, { cachedAt: now });

  boardRefreshInFlight = fetchGingrBackOfHouse({ allReservationTypes: true })
    .then(async (board) => {
      if (board.source === "gingr_back_of_house") {
        await writeCacheJson(GINGR_SHARED_BOARD_CACHE_URL, { ...board, cachedAt: Date.now() });
      }
      await recordGingrBackOfHouseHeartbeat(board, now).catch(() => undefined);
    })
    .catch(() => undefined)
    .finally(() => {
      boardRefreshInFlight = null;
    });

  await boardRefreshInFlight;
  return { refreshed: true, reason: null };
}
