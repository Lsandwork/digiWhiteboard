// @ts-expect-error OpenNext generates this module before Wrangler bundles the Worker.
import handler from "./.open-next/worker.js";
import * as Sentry from "@sentry/cloudflare";

export { FitdogBrowserBudget } from "./browser-budget-do";

type WorkerEnv = {
  CRON_SECRET?: string;
  CLOUDFLARE_CRONS_ENABLED?: string;
  SENTRY_DSN?: string;
  ENVIRONMENT?: string;
  WORKER_SELF_REFERENCE?: {
    fetch: (input: Request) => Promise<Response>;
  };
};

const workerHandler = {
  fetch: handler.fetch,
  async scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    // Do not add a cron trigger to this script. Preview deploy then fails with
    // startup CPU error 10021. workers/schedule is the tiny trigger. This
    // handler stays for a manual invocation and no-ops until explicitly enabled.
    if (env.CLOUDFLARE_CRONS_ENABLED !== "true") {
      console.info("Cloudflare scheduled execution is disabled", {
        environment: env.ENVIRONMENT,
        cron: controller.cron
      });
      return;
    }

    const secret = env.CRON_SECRET?.trim();
    const binding = env.WORKER_SELF_REFERENCE;
    if (!secret || !binding) {
      console.error("Cloudflare scheduled execution is missing its dispatch binding or secret", {
        hasSecret: Boolean(secret),
        hasBinding: Boolean(binding)
      });
      return;
    }

    const request = new Request("https://digiwhiteboard/api/cron/dispatch", {
      headers: { authorization: `Bearer ${secret}` }
    });
    ctx.waitUntil(
      binding
        .fetch(request)
        .then((response) => {
          console.info("Cloudflare scheduled dispatch finished", { status: response.status, cron: controller.cron });
          return response.body?.cancel();
        })
        .catch((error: unknown) => {
          console.error("Cloudflare scheduled dispatch failed", {
            message: error instanceof Error ? error.message : "dispatch failed"
          });
        })
    );
  }
};

export default Sentry.withSentry(
  (env: WorkerEnv) => ({
    dsn: env.SENTRY_DSN,
    enabled: Boolean(env.SENTRY_DSN),
    environment: env.ENVIRONMENT,
    tracesSampleRate: 0.1,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false
    }
  }),
  workerHandler
);
