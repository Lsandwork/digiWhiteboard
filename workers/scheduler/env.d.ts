/** Bindings for digiwhiteboard-scheduler. Types only; they are erased at runtime. */
interface SchedulerAppBinding {
  fetch(input: Request): Promise<Response>;
}

interface Env {
  CLOUDFLARE_CRONS_ENABLED: string;
  APP_DISPATCH_URL: string;
  SCHEDULER_DISPATCH_SECRET: string;
  APP: SchedulerAppBinding;
}

interface ScheduledController {
  readonly cron: string;
  readonly scheduledTime: number;
}
