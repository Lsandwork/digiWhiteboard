// @ts-expect-error OpenNext generates this module before Wrangler bundles the Worker.
import handler from "./.open-next/worker.js";
import * as Sentry from "@sentry/cloudflare";
import { scrubSentryBreadcrumb, scrubSentryEvent } from "./lib/sentry-scrub";

export { FitdogBrowserBudget } from "./browser-budget-do";

type WorkerEnv = {
  CRON_SECRET?: string;
  CLOUDFLARE_CRONS_ENABLED?: string;
  SENTRY_DSN?: string;
  ENVIRONMENT?: string;
};

const workerHandler = {
  fetch: handler.fetch,
  async scheduled(controller: ScheduledController, env: WorkerEnv): Promise<void> {
    // Vercel remains the scheduler until an explicitly enabled Cloudflare cron
    // migration. Keep the Worker trigger-free and observable in the meantime.
    console.info("Cloudflare scheduled execution is disabled", {
      environment: env.ENVIRONMENT,
      cron: controller.cron
    });
  }
};

export default Sentry.withSentry(
  (env: WorkerEnv) => ({
    dsn: env.SENTRY_DSN,
    enabled: Boolean(env.SENTRY_DSN),
    environment: env.ENVIRONMENT,
    tracesSampleRate: 0.1,
    beforeSend(event) {
      return scrubSentryEvent(event);
    },
    beforeSendTransaction(event) {
      return scrubSentryEvent(event);
    },
    beforeBreadcrumb(breadcrumb) {
      return scrubSentryBreadcrumb(breadcrumb);
    },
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
