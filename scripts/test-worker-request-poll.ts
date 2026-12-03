import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  __resetGingrBoardRefreshForTests,
  __setGingrBoardRefreshCacheForTests,
  GINGR_SHARED_BOARD_CACHE_URL,
  refreshGingrBoardCache
} from "../lib/gingr-board-refresh";
import { hardRefreshPollDelayMs, TV_HARD_REFRESH_OWNED_POLL_MS, TV_HARD_REFRESH_POLL_MS } from "../lib/tv-hard-refresh";
import { TV_HARD_REFRESH_BOOT_SCRIPT } from "../lib/tv-hard-refresh-boot-script";
import { bindPagePoller, requestWhiteboardRefresh, whiteboardPollerCount } from "../lib/page-poller";

assert.equal(hardRefreshPollDelayMs(false), TV_HARD_REFRESH_POLL_MS);
assert.equal(TV_HARD_REFRESH_POLL_MS, 2_000);
assert.equal(hardRefreshPollDelayMs(true), TV_HARD_REFRESH_OWNED_POLL_MS);
assert.equal(TV_HARD_REFRESH_OWNED_POLL_MS, 30_000);

assert.match(TV_HARD_REFRESH_BOOT_SCRIPT, /__fitdogDisplaySyncOwned/);
assert.match(TV_HARD_REFRESH_BOOT_SCRIPT, /visibilityState==="hidden"/);

{
  const intervals: number[] = [];
  let ticks = 0;
  const fakeWindow = {
    setInterval(fn: () => void, ms: number) {
      intervals.push(ms);
      return intervals.length;
    },
    clearInterval() {
      return undefined;
    }
  };
  const fakeDocument = {
    visibilityState: "visible",
    addEventListener() {
      return undefined;
    },
    removeEventListener() {
      return undefined;
    }
  };
  Object.assign(globalThis, { window: fakeWindow, document: fakeDocument });

  const stopA = bindPagePoller("staff-board", 2_000, () => {
    ticks += 1;
  });
  const stopB = bindPagePoller("staff-board", 2_000, () => {
    ticks += 1;
  });
  assert.equal(intervals.length, 1, "two subscribers share one interval");
  assert.equal(whiteboardPollerCount("staff-board"), 2);
  assert.equal(requestWhiteboardRefresh("staff-board"), true);
  assert.equal(ticks, 1, "refetch now runs the latest tick once");
  assert.equal(requestWhiteboardRefresh("lobby-board"), false);
  stopA();
  assert.equal(whiteboardPollerCount("staff-board"), 1);
  stopB();
  assert.equal(whiteboardPollerCount("staff-board"), 0);
}

async function assertSharedGingrGate() {
  const store = new Map<string, string>();
  const cache = {
    async match(request: Request | string) {
      const url = typeof request === "string" ? request : request.url;
      const body = store.get(url);
      if (!body) return undefined;
      return new Response(body);
    },
    async put(request: Request | string, response: Response) {
      const url = typeof request === "string" ? request : request.url;
      store.set(url, await response.text());
    }
  };
  __resetGingrBoardRefreshForTests();
  __setGingrBoardRefreshCacheForTests(cache);

  const seededAt = 1_700_000_000_000;
  store.set(
    GINGR_SHARED_BOARD_CACHE_URL,
    JSON.stringify({
      checking_in: [],
      checking_out: [],
      source: "gingr_back_of_house",
      cachedAt: seededAt
    })
  );
  const shared = await refreshGingrBoardCache(seededAt + 500);
  assert.equal(shared.reason, "shared");
  assert.equal(shared.refreshed, false);

  __resetGingrBoardRefreshForTests({ keepCache: true });
  store.clear();
  store.set(
    "https://ruffops.internal/cache/gingr-back-of-house-claim",
    JSON.stringify({ cachedAt: seededAt + 1_000 })
  );
  const claimed = await refreshGingrBoardCache(seededAt + 1_500);
  assert.equal(claimed.reason, "shared");
  assert.equal(store.has(GINGR_SHARED_BOARD_CACHE_URL), false, "a claim must not publish an empty dog list");

  __resetGingrBoardRefreshForTests();
}

void assertSharedGingrGate().then(() => {
const refreshApi = readFileSync(join(process.cwd(), "lib/whiteboard-refresh.ts"), "utf8");
assert.match(refreshApi, /requestWhiteboardRefresh/);
assert.doesNotMatch(refreshApi, /supabase\.channel|postgres_changes/);

console.log("worker request poll tests passed");
});
