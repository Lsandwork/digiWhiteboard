import { getServiceSupabase } from "@/lib/supabase/server";
import { enabledTlCareSources, getTlDigiBoardSnapshot } from "./server";
import { TL_GINGR_SYNC_STALE_MS } from "./constants";
import { laServiceDate } from "./medication-windows";
import type { TlDigiBoardSnapshot } from "./types";

const SUPABASE_TIMEOUT_MS = 4_000;

export function scheduledCareHealth(
  enabled: { medication: boolean; feeding: boolean },
  snapshot?: TlDigiBoardSnapshot,
  now = Date.now()
) {
  const medicationLastSuccess = snapshot?.meta.lastMedicationSyncAt ?? null;
  const serviceDate = laServiceDate(new Date(now));
  const isCurrent = (lastSuccess: string | null) => {
    const time = Date.parse(lastSuccess ?? "");
    const age = now - time;
    return age >= 0 && age <= TL_GINGR_SYNC_STALE_MS && laServiceDate(new Date(time)) === serviceDate;
  };
  const medicationHealth = !enabled.medication ? "disabled"
    : snapshot?.meta.medicationsHealth !== "ok" ? snapshot?.meta.medicationsHealth ?? "error"
    : isCurrent(medicationLastSuccess) ? "ok" : "stale";
  const feedingLastSuccess = snapshot?.feeding?.lastSuccessfulSyncAt ?? null;
  const feedingHealth = !enabled.feeding ? "disabled"
    : snapshot?.feeding?.verified !== true ? snapshot?.feeding?.health ?? "source_error"
    : isCurrent(feedingLastSuccess) ? "ok" : "stale";
  return {
    ok: (!enabled.medication || medicationHealth === "ok") && (!enabled.feeding || feedingHealth === "ok"),
    medication: {
      health: medicationHealth, lastSuccessfulSyncAt: medicationLastSuccess,
      lastAttemptAt: snapshot?.meta.lastAttemptAt ?? null
    },
    feeding: {
      health: feedingHealth, lastSuccessfulSyncAt: feedingLastSuccess,
      lastAttemptAt: snapshot?.feeding?.checkedAt ?? null
    }
  };
}

/** Keep three database calls and the concurrent provider budgets inside the scheduler deadline. */
export async function runScheduledTlCareSync(slot: string) {
  const enabled = enabledTlCareSources();
  if (!enabled.medication && !enabled.feeding) return scheduledCareHealth(enabled);
  const snapshot = await getTlDigiBoardSnapshot(getServiceSupabase({ timeoutMs: SUPABASE_TIMEOUT_MS }), {
    scheduledSlot: slot + ":00.000Z", ...enabled
  });
  return scheduledCareHealth(enabled, snapshot);
}
