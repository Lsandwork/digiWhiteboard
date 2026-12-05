/**
 * Isolated cron Worker. The OpenNext app Worker does not export `scheduled`.
 *
 * Deploy stays idle: CLOUDFLARE_CRONS_ENABLED defaults to "false", and this
 * handler returns before any fetch unless that var is exactly "true".
 * Do not deploy this beside PR #394's workers/schedule. One cron Worker only.
 * See the pull request for the integration order with #394 and #397.
 */
import { runSchedulerTick } from "../../../lib/scheduler/run-tick";

const scheduler = {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await runSchedulerTick({
      cronEnabled: env.CLOUDFLARE_CRONS_ENABLED,
      secret: env.SCHEDULER_DISPATCH_SECRET,
      dispatchUrl: env.APP_DISPATCH_URL,
      binding: env.APP,
      now: new Date(),
      attemptTimeoutMs: 58_000
    });
  }
};

export default scheduler;
