import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  WHITEBOARD_SYNC_EVENT,
  WHITEBOARD_SYNC_TOPIC,
  acceptWhiteboardSyncSignal,
  buildWhiteboardSyncBroadcastRequest,
  buildWhiteboardSyncPayload,
  sanitizeWhiteboardSyncPayload
} from "../lib/whiteboard/sync-signal-shared";
import { bindWhiteboardSyncSignal } from "../lib/whiteboard/sync-signal-client";

const now = new Date("2026-06-30T12:00:00.000Z");
const signal = buildWhiteboardSyncPayload("check_in", 4, now);
assert.deepEqual(signal, {
  scope: "dogs",
  revision: 4,
  reason: "check_in",
  at: "2026-06-30T12:00:00.000Z"
});

assert.equal(
  sanitizeWhiteboardSyncPayload({
    ...signal,
    animal_name: "Atlas",
    owner_name: "Victoria",
    notes: "medication"
  }),
  null
);
assert.equal(sanitizeWhiteboardSyncPayload({ scope: "dogs", reason: "secret", at: signal.at }), null);
assert.equal(sanitizeWhiteboardSyncPayload({ scope: "owners", reason: "check_in", at: signal.at }), null);

const seen = { revision: 0 };
assert.equal(acceptWhiteboardSyncSignal(signal, seen), true);
assert.equal(acceptWhiteboardSyncSignal(signal, seen), false);
assert.equal(acceptWhiteboardSyncSignal(buildWhiteboardSyncPayload("check_out", 5, now), seen), true);
assert.equal(acceptWhiteboardSyncSignal(buildWhiteboardSyncPayload("occupancy", null, now), seen), true);

const request = buildWhiteboardSyncBroadcastRequest("https://example.supabase.co/", signal);
assert.equal(request.url, "https://example.supabase.co/realtime/v1/api/broadcast");
assert.equal(request.body.messages[0]?.topic, WHITEBOARD_SYNC_TOPIC);
assert.equal(request.body.messages[0]?.event, WHITEBOARD_SYNC_EVENT);
assert.equal(request.body.messages[0]?.private, false);
assert.deepEqual(Object.keys(request.body.messages[0]?.payload ?? {}).sort(), ["at", "reason", "revision", "scope"]);

const delivered: string[] = [];
bindWhiteboardSyncSignal(
  {
    on(_event, _filter, callback) {
      callback({ payload: signal });
      callback({ payload: { ...signal, animal_name: "Atlas" } });
      callback({ payload: buildWhiteboardSyncPayload("check_out", 9, now) });
    }
  },
  (next) => delivered.push(next.reason)
);
assert.deepEqual(delivered, ["check_in", "check_out"]);

const clientSource = readFileSync("lib/whiteboard/sync-signal-client.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
assert.doesNotMatch(clientSource, /setInterval|live_transition_dogs|pollMs|requestPagePollerRefresh/);
const hookSource = readFileSync("hooks/useWhiteboardSyncSignal.ts", "utf8");
assert.match(hookSource, /requestWhiteboardRefresh\(page\)/);
assert.match(hookSource, /channel\(WHITEBOARD_SYNC_TOPIC\)/);
assert.doesNotMatch(hookSource, /setInterval|requestPagePollerRefresh/);
const staffSource = readFileSync("components/BoardClient.tsx", "utf8");
const lobbySource = readFileSync("components/lobby/LobbyCheckoutBoard.tsx", "utf8");
assert.equal(staffSource.match(/useWhiteboardSyncSignal\("staff-board"\)/g)?.length, 1);
assert.equal(lobbySource.match(/useWhiteboardSyncSignal\("lobby-board"\)/g)?.length, 1);
const serverSource = readFileSync("lib/whiteboard/sync-signal.ts", "utf8");
assert.doesNotMatch(serverSource, /animal_name|owner_name|console\.(log|info|warn)\([^)]*payload/);

console.log("whiteboard-sync-signal checks passed");
