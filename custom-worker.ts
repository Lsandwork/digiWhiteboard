// @ts-expect-error OpenNext generates this module before Wrangler bundles the Worker.
import handler from "./.open-next/worker.js";
import * as Sentry from "@sentry/cloudflare";
import { scrubSentryBreadcrumb, scrubSentryEvent } from "./lib/sentry-scrub";

export { FitdogBrowserBudget } from "./browser-budget-do";

type WorkerEnv = {
  SENTRY_DSN?: string;
  ENVIRONMENT?: string;
};

// No scheduled handler. A cron on this OpenNext script blows the startup CPU
// limit, and the handler was measured in the 494–862ms startup path. Cron
// lives only on workers/scheduler, which stays off until CLOUDFLARE_CRONS_ENABLED
// is the exact string "true".
const workerHandler = {
  fetch: handler.fetch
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
