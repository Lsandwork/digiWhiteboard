/**
 * Publish one sanitized whiteboard wake-up.
 *
 * Prefer the database function `whiteboard_sync_signal_bump` (migration 121,
 * not applied by this branch). That function broadcasts from the write
 * transaction. Until the migration is applied, this module sends the same
 * four fields over the Realtime HTTP broadcast API.
 *
 * Never log the payload. Never add dog, owner, note, or photo fields.
 */

import { getServiceSupabase } from "@/lib/supabase/server";
import {
  buildWhiteboardSyncBroadcastRequest,
  buildWhiteboardSyncPayload,
  type WhiteboardSyncReason,
  type WhiteboardSyncSignal
} from "@/lib/whiteboard/sync-signal-shared";

const BROADCAST_TIMEOUT_MS = 800;

async function bumpWhiteboardSyncSignal(reason: WhiteboardSyncReason) {
  try {
    const supabase = getServiceSupabase({ timeoutMs: BROADCAST_TIMEOUT_MS });
    const { data, error } = await supabase.rpc("whiteboard_sync_signal_bump", { p_reason: reason });
    if (error) return null;
    const revision = typeof data === "number" ? data : Number(data);
    if (!Number.isInteger(revision) || revision < 0) return null;
    return revision;
  } catch {
    return null;
  }
}

async function broadcastWhiteboardSyncSignal(signal: WhiteboardSyncSignal) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) return false;

  const { url, body } = buildWhiteboardSyncBroadcastRequest(supabaseUrl, signal);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BROADCAST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!response.ok) {
      console.warn("[whiteboard-sync] realtime rejected broadcast", { status: response.status });
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[whiteboard-sync] publish failed; the shared poller fallback will recover", {
      error: error instanceof Error ? error.message : "unknown"
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wake displays. Returns whether the HTTP broadcast was accepted.
 * The database bump broadcasts inside the write when migration 121 is
 * applied. Its send is best-effort, so the HTTP message is always sent
 * too. Both carry the same revision when the bump succeeded, and the
 * client drops the duplicate.
 */
export async function publishWhiteboardSyncSignal(reason: WhiteboardSyncReason, now = new Date()) {
  const revision = await bumpWhiteboardSyncSignal(reason);
  return broadcastWhiteboardSyncSignal(buildWhiteboardSyncPayload(reason, revision, now));
}
