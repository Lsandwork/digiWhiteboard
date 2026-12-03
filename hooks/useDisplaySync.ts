"use client";

import { useEffect, useRef } from "react";
import { runDisplaySyncTick, subscribeDisplaySync } from "@/lib/display-sync-poller";
import { retainSlowHardRefresh } from "@/lib/tv-hard-refresh";

type UseDisplaySyncOptions = {
  enabled?: boolean;
  onContentUpdate?: () => void;
  /**
   * Accepted for existing callers. The page poller owns the cadence
   * (DISPLAY_SYNC_POLL_MS) so a second interval cannot be introduced here.
   */
  pollIntervalMs?: number;
};

export function useDisplaySync({
  enabled = true,
  onContentUpdate
}: UseDisplaySyncOptions = {}) {
  const listenerRef = useRef<{ onContentUpdate?: () => void }>({});
  listenerRef.current.onContentUpdate = onContentUpdate;

  useEffect(() => {
    if (!enabled) return;
    const releaseSlowHardRefresh = retainSlowHardRefresh();
    const unsubscribe = subscribeDisplaySync(listenerRef.current);
    // Baseline read only. Repeats come from the single page poller.
    void runDisplaySyncTick();
    return () => {
      unsubscribe();
      releaseSlowHardRefresh();
    };
  }, [enabled]);
}
