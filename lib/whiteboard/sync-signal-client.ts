/**
 * Deliver a sanitized signal to the page poller already mounted by
 * `oakley/worker-request-optimization`.
 *
 * Do not add an interval, a heartbeat, or a second fetch loop here.
 * `useWhiteboardSyncSignal` subscribes once per open page and calls
 * `requestWhiteboardRefresh` from `lib/whiteboard-refresh.ts`.
 * That poller refetches the allowlisted routes:
 *   - GET /api/board/checkouts  (projectLiveBoardResponse, PR #401)
 *   - GET /api/live-board       (projectLiveBoardResponse, PR #401)
 *   - GET /api/whiteboard/state (projectWhiteboardStateResponse, PR #401)
 *   - GET /api/lobby/checkouts  (existing lobby allowlist / session gate)
 * Do not subscribe to the dog table and do not render this payload.
 */

import {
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
