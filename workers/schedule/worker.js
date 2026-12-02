/**
 * Tiny cron Worker. The OpenNext script cannot own a cron trigger: preview
 * deploy then fails with startup CPU error 10021. This script only fetches
 * the dispatch route. It does not send messages or touch customer data.
 */
export default {
  async scheduled(_controller, env, ctx) {
    if (env.CLOUDFLARE_CRONS_ENABLED !== "true") {
      console.info("digiwhiteboard schedule is disabled");
      return;
    }
    const secret = typeof env.CRON_SECRET === "string" ? env.CRON_SECRET.trim() : "";
    const url = typeof env.DISPATCH_URL === "string" ? env.DISPATCH_URL : "";
    if (!secret || !url) {
      console.error("digiwhiteboard schedule is missing CRON_SECRET or DISPATCH_URL");
      return;
    }
    const request = new Request(url, { headers: { authorization: `Bearer ${secret}` } });
    ctx.waitUntil(
      fetch(request)
        .then((response) => {
          console.info("digiwhiteboard schedule dispatch finished", { status: response.status });
          return response.body?.cancel();
        })
        .catch((error) => {
          console.error("digiwhiteboard schedule dispatch failed", {
            message: error instanceof Error ? error.message : "dispatch failed"
          });
        })
    );
  }
};
