import type { Browser } from "playwright-core";
import { FITDOG_BROWSER_ACTIVE_LEASE_MS } from "@/lib/fitdog-ops/browser-budget-core";

type BrowserBudgetEnv = {
  FITDOG_BROWSER?: unknown;
  FITDOG_BROWSER_ENABLED?: string;
  FITDOG_BROWSER_MAX_DAILY_LAUNCHES?: string;
  FITDOG_BROWSER_MAX_CONCURRENT_LAUNCHES?: string;
  FITDOG_BROWSER_BUDGET?: {
    idFromName: (name: string) => unknown;
    get: (id: unknown) => { fetch: (request: Request) => Promise<Response> };
  };
};

export async function launchFitdogBrowser(): Promise<{ browser: Browser; close: () => Promise<void> }> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = getCloudflareContext();
  const cloudflareEnv = env as unknown as BrowserBudgetEnv;
  if (cloudflareEnv.FITDOG_BROWSER_ENABLED !== "true" || !cloudflareEnv.FITDOG_BROWSER || !cloudflareEnv.FITDOG_BROWSER_BUDGET) {
    throw new Error("Fitdog Browser Run is disabled because its usage guard is unavailable.");
  }
  const maxDailyLaunches = Number(cloudflareEnv.FITDOG_BROWSER_MAX_DAILY_LAUNCHES);
  const maxConcurrentLaunches = Number(cloudflareEnv.FITDOG_BROWSER_MAX_CONCURRENT_LAUNCHES);
  if (!Number.isSafeInteger(maxDailyLaunches) || maxDailyLaunches < 1 || maxDailyLaunches > 9 || !Number.isSafeInteger(maxConcurrentLaunches) || maxConcurrentLaunches < 1 || maxConcurrentLaunches > 3) {
    throw new Error("Fitdog Browser Run is disabled because its usage limits are invalid.");
  }
  const stub = cloudflareEnv.FITDOG_BROWSER_BUDGET.get(cloudflareEnv.FITDOG_BROWSER_BUDGET.idFromName("fitdog-browser-run-budget"));
  const reserve = await stub.fetch(new Request("https://fitdog-browser-budget/reserve", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxDailyLaunches, maxConcurrentLaunches })
  }));
  const reservation = (await reserve.json()) as { sessionId?: unknown };
  if (!reserve.ok || typeof reservation.sessionId !== "string") throw new Error("Fitdog Browser Run was blocked by its daily usage guard.");
  const { launch } = await import("@cloudflare/playwright");
  const browser = (await launch(cloudflareEnv.FITDOG_BROWSER as never)) as unknown as Browser;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await browser.close().catch(() => undefined);
    await stub.fetch(new Request("https://fitdog-browser-budget/release", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: reservation.sessionId }) })).catch(() => undefined);
  };
  const timeout = setTimeout(() => void close(), FITDOG_BROWSER_ACTIVE_LEASE_MS - 5_000);
  return { browser, close: async () => { clearTimeout(timeout); await close(); } };
}
