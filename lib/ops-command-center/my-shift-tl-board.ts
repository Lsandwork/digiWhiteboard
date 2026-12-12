import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { rehydrateTlBoardSnapshot, tlBoardSnapshotNeedsBackgroundSync } from "@/lib/tl-digi-board/board-state";
import {
  TL_BOARD_PUBLIC_BACKGROUND_SYNC_COOLDOWN_MS,
  TL_GINGR_SYNC_BUDGET_MS
} from "@/lib/tl-digi-board/constants";
import { isTlGingrKeyConfigured } from "@/lib/tl-digi-board/gingr-auth";
import { logTlGingrSyncEvent } from "@/lib/tl-digi-board/observability";
import type { TlDigiBoardSnapshot } from "@/lib/tl-digi-board/types";
import { withTimeoutFallback } from "@/lib/server-ttl-cache";
import { getServiceSupabase } from "@/lib/supabase/server";

let lastMyShiftBackgroundSyncAt = 0;

/** When TL cron/scheduler is off, refresh inline once snapshot is older than this. */
export const MY_SHIFT_TL_INLINE_REFRESH_AFTER_MS = 60 * 60 * 1000;

const MY_SHIFT_TL_INLINE_REFRESH_TIMEOUT_MS = Math.min(TL_GINGR_SYNC_BUDGET_MS, 22_000);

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
 * Load Team Lead medication snapshot for My Shift care panels.
 * Matches public TL board behavior: read Supabase first, then refresh Gingr when delayed/stale.
 * Isolated from live floor / feeding enrichment.
 */
export async function loadTlDigiBoardForMyShift(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<TlDigiBoardSnapshot | null> {
  const now = options?.now ?? new Date();
  const { loadTlDigiBoardSnapshot, getTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  const rehydrated = cached ? rehydrateTlBoardSnapshot(cached, now) : null;

  if (!isTlGingrKeyConfigured()) return rehydrated;

  const needsSync = tlBoardSnapshotNeedsBackgroundSync(cached, now);
  const lastOk = cached?.meta?.lastSuccessfulSyncAt;
  const ageMs = lastOk ? now.getTime() - new Date(lastOk).getTime() : Number.POSITIVE_INFINITY;

  if (needsSync && ageMs > MY_SHIFT_TL_INLINE_REFRESH_AFTER_MS) {
    const refreshed = await withTimeoutFallback(
      getTlDigiBoardSnapshot(supabase, { forceRefresh: true }),
      MY_SHIFT_TL_INLINE_REFRESH_TIMEOUT_MS,
      rehydrated
    );
    if (refreshed?.meta?.lastSuccessfulSyncAt && refreshed.meta.lastSuccessfulSyncAt !== lastOk) {
      return rehydrateTlBoardSnapshot(refreshed, now);
    }
    scheduleMyShiftTlBackgroundSync();
    return rehydrated;
  }

  if (needsSync) scheduleMyShiftTlBackgroundSync();
  return rehydrated;
}