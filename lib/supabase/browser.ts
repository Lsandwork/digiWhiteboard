import { createClient } from "@supabase/supabase-js";

let browserSupabase: ReturnType<typeof createClient> | null = null;
let pendingConfig: Promise<ReturnType<typeof createClient> | null> | null = null;

function isConfiguredUrl(value: string | undefined): value is string {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  if (trimmed.includes("PASTE_") || trimmed.includes("YOUR_")) return false;
  return /^https?:\/\//.test(trimmed);
}

function isConfiguredAnonKey(value: string | undefined): value is string {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  if (trimmed.includes("PASTE_") || trimmed.includes("YOUR_")) return false;
  return /^sb_publishable_[A-Za-z0-9_-]+$/.test(trimmed) || (trimmed.split(".").length === 3 && trimmed.length > 40);
}

function getBrowserSupabase(url: string | undefined, anonKey: string | undefined) {
  if (!isConfiguredUrl(url) || !isConfiguredAnonKey(anonKey)) {
    return null;
  }

  if (!browserSupabase) {
    try {
      browserSupabase = createClient(url, anonKey, {
        realtime: {
          // When Supabase/Cloudflare 522s, default reconnect storms freeze admin tabs.
          heartbeatIntervalMs: 30_000,
          reconnectAfterMs: (tries: number) => Math.min(1_000 * 2 ** Math.max(0, tries), 30_000)
        }
      });
    } catch {
      return null;
    }
  }

  return browserSupabase;
}

async function fetchBrowserSupabase() {
  try {
    const response = await fetch("/api/board/realtime-config", { signal: AbortSignal.timeout(5_000) });
    if (!response.ok || response.status === 204) return null;
    const { url, anonKey } = await response.json();
    return getBrowserSupabase(typeof url === "string" ? url : undefined, typeof anonKey === "string" ? anonKey : undefined);
  } catch {
    return null;
  }
}

export function withBrowserSupabase(subscribe: (client: typeof browserSupabase) => void | (() => void)) {
  const client = browserSupabase ?? getBrowserSupabase(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  if (client) return subscribe(client);

  pendingConfig ??= fetchBrowserSupabase().finally(() => { pendingConfig = null; });
  let cancelled = false;
  let unsubscribe: void | (() => void);
  void pendingConfig.then((configured) => {
    if (!cancelled) unsubscribe = subscribe(configured);
  });
  return () => {
    cancelled = true;
    unsubscribe?.();
  };
}
