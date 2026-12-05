import { getServiceSupabase } from "@/lib/supabase/server";
import { parseFeedingContract } from "./gingr-feeding";
import { getTlDigiBoardSnapshot } from "./server";

const SUPABASE_TIMEOUT_MS = 4_000;

/** Keep three database calls and the provider budget inside the scheduler's 58-second deadline. */
export async function runScheduledTlCareSync(slot: string) {
  if (!parseFeedingContract(process.env.TL_GINGR_FEEDING_CONTRACT)) {
    return { ok: false, health: "feeding_unverified", lastSuccessfulSyncAt: null, lastAttemptAt: null };
  }
  const snapshot = await getTlDigiBoardSnapshot(getServiceSupabase({ timeoutMs: SUPABASE_TIMEOUT_MS }), {
    scheduledSlot: slot + ":00.000Z"
  });
  const health = snapshot.feeding?.verified === true ? snapshot.meta.gingrSyncHealth : "feeding_unverified";
  return {
    ok: health === "live",
    health,
    lastSuccessfulSyncAt: snapshot.meta.lastSuccessfulSyncAt,
    lastAttemptAt: snapshot.meta.lastAttemptAt
  };
}
