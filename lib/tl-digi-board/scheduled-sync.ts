import { getServiceSupabase } from "@/lib/supabase/server";
import { getTlDigiBoardSnapshot } from "./server";

const SUPABASE_TIMEOUT_MS = 4_000;

/** Keep three database calls and the provider budget inside the scheduler's 58-second deadline. */
export async function runScheduledTlCareSync(slot: string) {
  const snapshot = await getTlDigiBoardSnapshot(getServiceSupabase({ timeoutMs: SUPABASE_TIMEOUT_MS }), {
    scheduledSlot: slot + ":00.000Z"
  });
  return {
    ok: snapshot.meta.gingrSyncHealth === "live",
    health: snapshot.meta.gingrSyncHealth,
    lastSuccessfulSyncAt: snapshot.meta.lastSuccessfulSyncAt,
    lastAttemptAt: snapshot.meta.lastAttemptAt
  };
}
