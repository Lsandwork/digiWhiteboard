/**
 * Deliver a sanitized signal to the shared per-page poller.
 *
 * Do not add an interval, a heartbeat, or a second fetch loop here.
 * After `oakley/worker-request-optimization` lands, subscribe once and call
 * `requestPagePollerRefresh` for each id from `whiteboardRefetchPollerIds`.
 * Those pollers already refetch:
 *   - GET /api/board/checkouts  (projectLiveBoardResponse, PR #401)
 *   - GET /api/live-board       (projectLiveBoardResponse, PR #401)
 *   - GET /api/whiteboard/state (projectWhiteboardStateResponse, PR #401)
 *   - GET /api/lobby/checkouts  (existing lobby allowlist / session gate)
 * Do not subscribe to the dog table and do not render this payload.
 */

import {
  WHITEBOARD_REFETCH_POLLER_IDS,
  WHITEBOARD_SYNC_EVENT,
  acceptWhiteboardSyncSignal,
  sanitizeWhiteboardSyncPayload,
  type WhiteboardSyncSignal
} from "@/lib/whiteboard/sync-signal-shared";

export type WhiteboardSyncBroadcastChannel = {
  on(
    event: "broadcast",
    filter: { event: string },
    callback: (message: { payload?: unknown }) => void
  ): void;
};

export function whiteboardRefetchPollerIds(_signal: WhiteboardSyncSignal) {
  return WHITEBOARD_REFETCH_POLLER_IDS;
}

export function bindWhiteboardSyncSignal(
  channel: WhiteboardSyncBroadcastChannel,
  onSignal: (signal: WhiteboardSyncSignal) => void,
  seen: { revision: number } = { revision: 0 }
) {
  channel.on("broadcast", { event: WHITEBOARD_SYNC_EVENT }, (message) => {
    const signal = sanitizeWhiteboardSyncPayload(message?.payload);
    if (!signal || !acceptWhiteboardSyncSignal(signal, seen)) return;
    onSignal(signal);
  });
}
