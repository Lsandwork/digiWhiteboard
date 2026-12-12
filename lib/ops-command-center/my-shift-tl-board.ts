import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { rehydrateTlBoardSnapshot, tlBoardSnapshotNeedsBackgroundSync } from "@/lib/tl-digi-board/board-state";
import { TL_BOARD_PUBLIC_BACKGROUND_SYNC_COOLDOWN_MS, TL_GINGR_SYNC_BUDGET_MS } from "@/lib/tl-digi-board/constants";
import { isTlGingrKeyConfigured } from "@/lib/tl-digi-board/gingr-auth";
import { logTlGingrSyncEvent } from "@/lib/tl-digi-board/observability";
import type { TlDigiBoardSnapshot } from "@/lib/tl-digi-board/types";
import { getServiceSupabase } from "@/lib/supabase/server";

let lastMyShiftBackgroundSyncAt = 0;

/** Stale threshold referenced in My Shift care messaging (see `my-shift-care.ts`). */
export const MY_SHIFT_TL_INLINE_REFRESH_AFTER_MS = 60 * 60 * 1000;

function scheduleMyShiftTlBackgroundSync(): void {
  const nowMs = Date.now();
  if (nowMs - lastMyShiftBackgroundSyncAt < TL_BOARD_PUBLIC_BACKGROUND_SYNC_COOLDOWN_MS) return;
  lastMyShiftBackgroundSyncAt = nowMs;
  void (async () => {
    try {
      const client = getServiceSupabase({ timeoutMs: 20_000 });
      const { getTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
      await getTlDigiBoardSnapshot(client, { forceRefresh: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "My Shift TL background sync failed";
      logTlGingrSyncEvent("GINGR_SYNC_FAILURE", { error: message, source: "my_shift_snapshot" });
    }
  })();
}

/**
 * Load Team Lead medication snapshot for My Shift care panels (fast Supabase read only).
 * Gingr refresh is scheduled separately — the ops snapshot builder has a ~6s per-probe budget
 * and cannot await the 45s TL sync. Use `POST /api/admin/my-shift/tl-medication-sync` to await.
 */
export async function loadTlDigiBoardForMyShift(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<TlDigiBoardSnapshot | null> {
  const now = options?.now ?? new Date();
  const { loadTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  const rehydrated = cached ? rehydrateTlBoardSnapshot(cached, now) : null;

  if (!isTlGingrKeyConfigured()) return rehydrated;

  if (tlBoardSnapshotNeedsBackgroundSync(cached, now)) {
    scheduleMyShiftTlBackgroundSync();
  }
  return rehydrated;
}

export type TlMedicationSyncResult = {
  ok: boolean;
  lastSuccessfulSyncAt: string | null;
  lastAttemptAt: string | null;
  gingrSyncHealth: string | null;
  medicationsHealth: string | null;
  lastError: string | null;
  medicationCount: number;
  remaining: number;
};

/** Await one full TL Gingr pull + Supabase persist (cron-equivalent). */
export async function awaitTlDigiBoardMedicationSyncForMyShift(): Promise<TlMedicationSyncResult> {
  if (!isTlGingrKeyConfigured()) {
    throw new Error("TL_GINGR_KEY (or GINGR_API_KEY) is not configured on this environment.");
  }
  const client = getServiceSupabase({ timeoutMs: TL_GINGR_SYNC_BUDGET_MS + 5_000 });
  const { getTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const snapshot = await getTlDigiBoardSnapshot(client, { forceRefresh: true });
  const meta = snapshot.meta;
  const ok = Boolean(meta.lastSuccessfulSyncAt) && meta.medicationsHealth !== "error";
  return {
    ok,
    lastSuccessfulSyncAt: meta.lastSuccessfulSyncAt,
    lastAttemptAt: meta.lastAttemptAt,
    gingrSyncHealth: meta.gingrSyncHealth,
    medicationsHealth: meta.medicationsHealth,
    lastError: meta.lastError,
    medicationCount: snapshot.medications.length,
    remaining: snapshot.summary.remaining
  };
}