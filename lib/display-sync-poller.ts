import { applyDisplaySyncUpdate, fetchDisplaySyncState } from "@/lib/display-keeper-client";
import { readStoredDisplaySync, writeStoredDisplaySync, type DisplaySyncState } from "@/lib/display-sync";

type DisplaySyncListener = {
  onContentUpdate?: () => void;
};

const listeners = new Set<DisplaySyncListener>();

let current: DisplaySyncState | null = null;
let inFlight: Promise<void> | null = null;

/**
 * One display-sync read shared by every hook on the page.
 * The staff/lobby page poller calls this from its single interval.
 */
export function runDisplaySyncTick() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const next = await fetchDisplaySyncState();
    if (!next) return;

    if (!current) {
      writeStoredDisplaySync(next);
      current = next;
      return;
    }

    const callbacks = [...listeners]
      .map((listener) => listener.onContentUpdate)
      .filter((callback): callback is () => void => typeof callback === "function");
    const result = applyDisplaySyncUpdate(next, current, () => {
      for (const callback of callbacks) callback();
    });
    if (result === "reloading") return;
    current = readStoredDisplaySync() ?? next;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function subscribeDisplaySync(listener: DisplaySyncListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
