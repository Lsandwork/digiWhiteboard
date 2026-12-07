import { parseTlDigiBoardSnapshot } from "./server";
import type { TlDigiBoardSnapshot } from "./types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export const TL_DIGI_BOARD_SNAPSHOT_ROW_ID = "tl_digi_board_snapshot";

export async function loadTlDigiBoardSnapshotFromStore(supabase: SupabaseClient): Promise<TlDigiBoardSnapshot | null> {
  const { data, error } = await supabase
    .from("tl_care_sync")
    .select("snapshot, lease_expires_at")
    .eq("id", true)
    .maybeSingle();
  if (error && error.code !== "PGRST205" && error.code !== "42P01") throw error;
  const snapshot = parseTlDigiBoardSnapshot(data?.snapshot);
  if (snapshot) {
    snapshot.meta.synchronizing = Date.parse(data?.lease_expires_at ?? "") > Date.now();
    return snapshot;
  }

  const { data: legacy, error: legacyError } = await supabase
    .from("admin_settings")
    .select("settings")
    .eq("id", TL_DIGI_BOARD_SNAPSHOT_ROW_ID)
    .maybeSingle();
  if (legacyError) throw legacyError;
  return parseTlDigiBoardSnapshot(legacy?.settings);
}

export async function claimTlCareSync(supabase: SupabaseClient, scheduledSlot?: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("claim_tl_care_sync", { p_slot: scheduledSlot ?? null });
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

export async function publishTlCareSync(
  supabase: SupabaseClient,
  startedAt: string,
  snapshot: TlDigiBoardSnapshot
): Promise<void> {
  const { data, error } = await supabase.rpc("publish_tl_care_sync", {
    p_started_at: startedAt,
    p_snapshot: snapshot
  });
  if (error) throw error;
  if (data !== true) throw new Error("Team Lead care sync lease expired before publication.");
}
