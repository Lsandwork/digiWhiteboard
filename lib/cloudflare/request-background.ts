/**
 * Run work after the HTTP response using Cloudflare waitUntil when available.
 * Falls back to fire-and-forget (cron outbox drain remains the durable backup).
 */
export function runInWorkerBackground(work: () => Promise<unknown>): void {
  try {
    // Dynamic import keeps unit tests and non-Worker runtimes from hard-failing.
    void import("@opennextjs/cloudflare").then(({ getCloudflareContext }) => {
      const ctx = getCloudflareContext()?.ctx;
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(work());
        return;
      }
      void work().catch((error) => {
        console.error("[request-background] background work failed", error);
      });
    });
  } catch (error) {
    void work().catch((inner) => {
      console.error("[request-background] background work failed", inner);
    });
    console.error("[request-background] waitUntil unavailable", error);
  }
}