/**
 * Sanitized wake-up for the one shared per-page poller.
 *
 * The payload is a counter and a reason code. It is not a dog, an owner, or
 * a notice body. Displays refetch through the allowlisted board routes; they
 * do not render this payload.
 *
 * This module does not poll. `oakley/worker-request-optimization` owns the
 * only poller (`requestPagePollerRefresh` in `lib/page-poller.ts`).
 */

export const WHITEBOARD_SYNC_TOPIC = "ruffops-whiteboard-sync";
export const WHITEBOARD_SYNC_EVENT = "refetch";
export const WHITEBOARD_SYNC_SCOPE = "dogs" as const;

/** Dog-card poller ids. Not `display-sync`: that path reloads the TV shell. */
export const WHITEBOARD_REFETCH_POLLER_IDS = ["staff-checkouts", "lobby-checkouts"] as const;

export type WhiteboardRefetchPollerId = (typeof WHITEBOARD_REFETCH_POLLER_IDS)[number];

export const WHITEBOARD_SYNC_REASONS = [
  "check_in",
  "check_out",
  "dog_rotation",
  "instructional_check_in",
  "occupancy"
] as const;

export type WhiteboardSyncReason = (typeof WHITEBOARD_SYNC_REASONS)[number];

export type WhiteboardSyncSignal = {
  scope: typeof WHITEBOARD_SYNC_SCOPE;
  revision: number | null;
  reason: WhiteboardSyncReason;
  at: string;
};

const SIGNAL_KEYS = new Set(["scope", "revision", "reason", "at"]);
const REASONS = new Set<string>(WHITEBOARD_SYNC_REASONS);

export function isWhiteboardSyncReason(value: unknown): value is WhiteboardSyncReason {
  return typeof value === "string" && REASONS.has(value);
}

/** Fail closed: an extra field rejects the whole message. */
export function sanitizeWhiteboardSyncPayload(value: unknown): WhiteboardSyncSignal | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!SIGNAL_KEYS.has(key)) return null;
  }
  if (record.scope !== WHITEBOARD_SYNC_SCOPE) return null;
  if (!isWhiteboardSyncReason(record.reason)) return null;
  if (typeof record.at !== "string" || record.at.length > 40) return null;
  const atMs = new Date(record.at).getTime();
  if (!Number.isFinite(atMs)) return null;

  let revision: number | null = null;
  if (record.revision != null) {
    if (typeof record.revision !== "number" || !Number.isInteger(record.revision) || record.revision < 0) {
      return null;
    }
    revision = record.revision;
  }

  return {
    scope: WHITEBOARD_SYNC_SCOPE,
    revision,
    reason: record.reason,
    at: new Date(atMs).toISOString()
  };
}

export function acceptWhiteboardSyncSignal(
  signal: WhiteboardSyncSignal,
  seen: { revision: number }
) {
  if (signal.revision == null) return true;
  if (signal.revision <= seen.revision) return false;
  seen.revision = signal.revision;
  return true;
}

export function buildWhiteboardSyncPayload(
  reason: WhiteboardSyncReason,
  revision: number | null,
  now = new Date()
): WhiteboardSyncSignal {
  return sanitizeWhiteboardSyncPayload({
    scope: WHITEBOARD_SYNC_SCOPE,
    revision,
    reason,
    at: now.toISOString()
  }) as WhiteboardSyncSignal;
}

export function buildWhiteboardSyncBroadcastRequest(supabaseUrl: string, signal: WhiteboardSyncSignal) {
  const base = supabaseUrl.replace(/\/+$/, "");
  return {
    url: `${base}/realtime/v1/api/broadcast`,
    body: {
      messages: [
        {
          topic: WHITEBOARD_SYNC_TOPIC,
          event: WHITEBOARD_SYNC_EVENT,
          payload: {
            scope: signal.scope,
            revision: signal.revision,
            reason: signal.reason,
            at: signal.at
          },
          private: false
        }
      ]
    }
  };
}
