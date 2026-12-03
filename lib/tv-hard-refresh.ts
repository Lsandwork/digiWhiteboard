export const TV_HARD_REFRESH_QUERY = "_r";
/**
 * Backup cadence before React's page poller is mounted.
 * Staff/lobby hard refresh still arrives within ~2s via display sync.
 */
export const TV_HARD_REFRESH_POLL_MS = 2_000;
/** Once a display page owns refresh, the boot script only backstops a dead page. */
export const TV_HARD_REFRESH_OWNED_POLL_MS = 30_000;
export const DISPLAY_SYNC_OWNED_FLAG = "__fitdogDisplaySyncOwned";
export const TV_HARD_REFRESH_ENDPOINT = "/api/display/hard-refresh";

let hardRefreshOwners = 0;

export function hardRefreshPollDelayMs(reactOwnsRefresh: boolean) {
  return reactOwnsRefresh ? TV_HARD_REFRESH_OWNED_POLL_MS : TV_HARD_REFRESH_POLL_MS;
}

/**
 * Tell the boot script that this document already refreshes itself.
 * Refcounted so display sync and the TL board can share one flag.
 */
export function retainSlowHardRefresh(): () => void {
  hardRefreshOwners += 1;
  if (typeof window !== "undefined") {
    (window as unknown as Record<string, boolean>)[DISPLAY_SYNC_OWNED_FLAG] = true;
  }
  return () => {
    hardRefreshOwners = Math.max(0, hardRefreshOwners - 1);
    if (hardRefreshOwners === 0 && typeof window !== "undefined") {
      (window as unknown as Record<string, boolean>)[DISPLAY_SYNC_OWNED_FLAG] = false;
    }
  };
}

const TV_WHITEBOARD_PREFIXES = [
  "/lobby",
  "/cast",
  "/cast-tv",
  "/staff-cast",
  "/lobby-cast",
  "/display",
  "/boards"
] as const;

export function isTvWhiteboardPath(pathname: string) {
  const path = String(pathname || "/").split("?")[0] || "/";
  if (path === "/") return true;
  return TV_WHITEBOARD_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function currentUrl() {
  return new URL(window.location.href);
}

/** Drop the cache-buster so the TV browser app stays on its pinned URL. */
export function stripHardRefreshQuery() {
  if (typeof window === "undefined") return;
  try {
    const url = currentUrl();
    if (!url.searchParams.has(TV_HARD_REFRESH_QUERY)) return;
    url.searchParams.delete(TV_HARD_REFRESH_QUERY);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore locked-down TV browsers.
  }
}

/**
 * Reload the whiteboard as if the TV browser just opened this same page:
 * a new document navigation to the same path, with a one-shot cache buster.
 */
export function visitPageAsNewNavigation() {
  if (typeof window === "undefined") return;
  try {
    const url = currentUrl();
    url.searchParams.delete(TV_HARD_REFRESH_QUERY);
    url.searchParams.set(TV_HARD_REFRESH_QUERY, String(Date.now()));
    window.location.replace(url.toString());
    return;
  } catch {
    // Some TV shells reject replace(); try a same-document assign next.
  }
  try {
    window.location.assign(`${window.location.pathname}${window.location.search}${window.location.hash}`);
    return;
  } catch {
    // Fall through.
  }
  try {
    window.location.reload();
  } catch {
    // Ignore locked-down TV browsers that reject navigation.
  }
}
