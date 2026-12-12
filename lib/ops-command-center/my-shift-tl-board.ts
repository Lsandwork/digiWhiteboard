import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { rehydrateTlBoardSnapshot, tlBoardSnapshotNeedsBackgroundSync } from "@/lib/tl-digi-board/board-state";
import { TL_GINGR_MEDICATION_SYNC_INTERVAL_MS, TL_GINGR_SYNC_BUDGET_MS } from "@/lib/tl-digi-board/constants";
import { isTlGingrKeyConfigured } from "@/lib/tl-digi-board/gingr-auth";
import type { TlDigiBoardSnapshot } from "@/lib/tl-digi-board/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { runInWorkerBackground } from "@/lib/cloudflare/request-background";

/** When TL snapshot is older than this, ops snapshot build awaits Gingr (not fire-and-forget). */
export const MY_SHIFT_TL_INLINE_REFRESH_AFTER_MS = 60 * 60 * 1000;

let inFlightAwaitSync: Promise<TlMedicationSyncResult> | null = null;
let lastAwaitedAtMs = 0;

export function pacificDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);
}

/** True when My Shift ops snapshot should block on a full TL Gingr sync before reading Supabase. */
export function shouldAwaitTlMedicationSyncForMyShift(
  cached: TlDigiBoardSnapshot | null,
  now: Date
): boolean {
  if (!isTlGingrKeyConfigured()) return false;
  if (!tlBoardSnapshotNeedsBackgroundSync(cached, now)) return false;
  const lastOk = cached?.meta?.lastSuccessfulSyncAt;
  if (!lastOk) return true;
  const ageMs = now.getTime() - new Date(lastOk).getTime();
  if (ageMs < TL_GINGR_MEDICATION_SYNC_INTERVAL_MS && lastAwaitedAtMs > 0) {
    return false;
  }
  const todayPt = pacificDateKey(now);
  const syncDayPt = pacificDateKey(new Date(lastOk));
  if (syncDayPt !== todayPt) return true;
  return ageMs >= MY_SHIFT_TL_INLINE_REFRESH_AFTER_MS;
}

export async function peekShouldAwaitTlMedicationSyncForMyShift(
  supabase: SupabaseClient,
  now?: Date
): Promise<boolean> {
  const at = now ?? new Date();
  const { loadTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  return shouldAwaitTlMedicationSyncForMyShift(cached, at);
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
  if (inFlightAwaitSync) return inFlightAwaitSync;

  inFlightAwaitSync = (async () => {
    const client = getServiceSupabase({ timeoutMs: TL_GINGR_SYNC_BUDGET_MS + 5_000 });
    const { getTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
    const snapshot = await getTlDigiBoardSnapshot(client, { forceRefresh: true });
    lastAwaitedAtMs = Date.now();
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
  })().finally(() => {
    inFlightAwaitSync = null;
  });

  return inFlightAwaitSync;
}

/**
 * Run before ops snapshot parallel probes when TL meds are stale (e.g. still on Nov 24).
 * Workers must await — fire-and-forget `after()` does not persist TL snapshots reliably.
 */
export async function ensureAwaitedTlMedicationSyncForMyShiftSnapshot(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<TlMedicationSyncResult | null> {
  const now = options?.now ?? new Date();
  const { loadTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  if (!shouldAwaitTlMedicationSyncForMyShift(cached, now)) return null;
  return awaitTlDigiBoardMedicationSyncForMyShift();
}

/**
 * Load Team Lead medication snapshot for My Shift care panels (Supabase read after optional await above).
 */
export async function loadTlDigiBoardForMyShift(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<TlDigiBoardSnapshot | null> {
  const now = options?.now ?? new Date();
  const { loadTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  return cached ? rehydrateTlBoardSnapshot(cached, now) : null;
}

/**
 * Non-blocking TL medication pull + Supabase persist (Workers `waitUntil` when available).
 * Lets previews with `CLOUDFLARE_CRONS_ENABLED=false` refresh meds without blocking the ops snapshot.
 */
export async function scheduleTlMedicationSyncInWorkerBackground(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<void> {
  if (!isTlGingrKeyConfigured()) return;
  const now = options?.now ?? new Date();
  const { loadTlDigiBoardSnapshot } = await import("@/lib/tl-digi-board/server");
  const cached = await loadTlDigiBoardSnapshot(supabase).catch(() => null);
  if (!shouldAwaitTlMedicationSyncForMyShift(cached, now) && !tlBoardSnapshotNeedsBackgroundSync(cached, now)) {
    return;
  }
  runInWorkerBackground(() => awaitTlDigiBoardMedicationSyncForMyShift());
}