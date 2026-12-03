/**
 * One interval per whiteboard page.
 *
 * Staff and lobby displays register a single poller. A sanitized change
 * signal (added separately) should call `requestWhiteboardRefresh` to refetch
 * immediately instead of opening another timer.
 *
 * Interval ticks pause while the document is hidden. An explicit refresh
 * still runs, so a visible TV that just received a signal is not delayed.
 */

export type WhiteboardPageId = "staff-board" | "lobby-board";

export type PagePollMode = "interval" | "now";

type PagePollTick = (mode: PagePollMode) => void;

type PagePollerEntry = {
  intervalMs: number;
  tick: PagePollTick;
  refs: number;
  timer: number;
  onVisibility: () => void;
};

const pollers = new Map<WhiteboardPageId, PagePollerEntry>();

function browserWindow() {
  return (globalThis as { window?: Window & typeof globalThis }).window ?? null;
}

function browserDocument() {
  return (globalThis as { document?: Document }).document ?? null;
}

function isHidden() {
  const documentRef = browserDocument();
  return Boolean(documentRef && documentRef.visibilityState === "hidden");
}

function runInterval(id: WhiteboardPageId) {
  if (isHidden()) return;
  pollers.get(id)?.tick("interval");
}

export function bindPagePoller(id: WhiteboardPageId, intervalMs: number, tick: PagePollTick): () => void {
  const windowRef = browserWindow();
  if (!windowRef) return () => undefined;

  const safeInterval = Math.max(250, intervalMs);
  let entry = pollers.get(id);
  if (!entry) {
    const onVisibility = () => {
      if (!isHidden()) pollers.get(id)?.tick("now");
    };
    entry = {
      intervalMs: safeInterval,
      tick,
      refs: 0,
      timer: windowRef.setInterval(() => runInterval(id), safeInterval),
      onVisibility
    };
    pollers.set(id, entry);
    const documentRef = browserDocument();
    if (documentRef) {
      documentRef.addEventListener("visibilitychange", onVisibility);
    }
  }

  entry.tick = tick;
  if (entry.intervalMs !== safeInterval) {
    windowRef.clearInterval(entry.timer);
    entry.intervalMs = safeInterval;
    entry.timer = windowRef.setInterval(() => runInterval(id), safeInterval);
  }
  entry.refs += 1;

  return () => {
    const current = pollers.get(id);
    if (!current) return;
    current.refs -= 1;
    if (current.refs > 0) return;
    browserWindow()?.clearInterval(current.timer);
    browserDocument()?.removeEventListener("visibilitychange", current.onVisibility);
    pollers.delete(id);
  };
}

/** Run the mounted page poller now. Returns false when that page is not open. */
export function requestWhiteboardRefresh(page: WhiteboardPageId): boolean {
  const entry = pollers.get(page);
  if (!entry) return false;
  entry.tick("now");
  return true;
}

export function whiteboardPollerCount(page: WhiteboardPageId) {
  return pollers.get(page)?.refs ?? 0;
}
