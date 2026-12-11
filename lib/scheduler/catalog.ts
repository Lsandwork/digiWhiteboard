import { isValidActivationCutoff } from "./eligibility";

export type CronField = "*" | number | number[];

/** automatic: master switch only. customer: second opt-in plus cutoff. manual: never dispatched. */
export type SchedulerJobClass = "automatic" | "customer" | "manual";

export type SchedulerJob = {
  id: string;
  path: string;
  minute: CronField;
  hour: CronField;
  classification: SchedulerJobClass;
};

/**
 * Schedules match the former vercel.json cron list (production cron dispatch is
 * external — see workers/scheduler). webhook-reconcile is intentionally absent:
 * that route belongs to PR #394 and does not exist on main. system-health-audit
 * stays manual because unattended auto-fix can hide dogs.
 * There is no catch-up of minutes that were missed while the scheduler was off.
 */
export const SCHEDULER_JOBS: SchedulerJob[] = [
  {
    id: "executive-assistant",
    path: "/api/cron/executive-assistant",
    minute: "*",
    hour: "*",
    classification: "automatic"
  },
  {
    id: "track-incidents-sync",
    path: "/api/cron/track-incidents-sync",
    minute: 5,
    hour: [12, 13],
    classification: "automatic"
  },
  {
    id: "my-shift-facility-feed",
    path: "/api/cron/my-shift-facility-feed",
    minute: 0,
    hour: "*",
    classification: "automatic"
  },
  {
    id: "cast-display-schedule",
    path: "/api/cron/cast-display-schedule",
    minute: [0, 15, 30, 45],
    hour: "*",
    classification: "automatic"
  },
  {
    id: "live-fleet-sync",
    path: "/api/cron/live-fleet-sync",
    minute: "*",
    hour: "*",
    classification: "automatic"
  },
  {
    id: "tl-digi-board-sync",
    path: "/api/cron/tl-digi-board-sync",
    minute: "*",
    hour: "*",
    classification: "automatic"
  },
  {
    id: "ruffly-jobs",
    path: "/api/cron/ruffly-jobs",
    minute: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55],
    hour: "*",
    classification: "customer"
  },
  {
    id: "ruffly-reconcile",
    path: "/api/cron/ruffly-reconcile",
    minute: 15,
    hour: [0, 6, 12, 18],
    classification: "customer"
  },
  {
    id: "route-eta-alerts",
    path: "/api/cron/route-eta-alerts",
    minute: "*",
    hour: "*",
    classification: "customer"
  },
  {
    id: "daily-reminders",
    path: "/api/cron/daily-reminders",
    minute: 0,
    hour: 13,
    classification: "customer"
  },
  {
    id: "walk-board-reminders",
    path: "/api/cron/walk-board-reminders",
    minute: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55],
    hour: "*",
    classification: "customer"
  },
  {
    id: "heat-alert",
    path: "/api/cron/heat-alert",
    minute: [0, 15, 30, 45],
    hour: "*",
    classification: "customer"
  },
  {
    id: "fitdog-sync",
    path: "/api/cron/fitdog-sync",
    minute: [0, 8, 16, 24, 32, 40, 48, 56],
    hour: "*",
    classification: "customer"
  },
  {
    id: "vip-rebook-alerts",
    path: "/api/cron/vip-rebook-alerts",
    minute: 30,
    hour: 13,
    classification: "customer"
  },
  {
    id: "vip-auto-book-directory",
    path: "/api/cron/vip-auto-book-directory",
    minute: 15,
    hour: 13,
    classification: "customer"
  },
  {
    id: "vip-gingr-last-booked",
    path: "/api/cron/vip-gingr-last-booked",
    minute: 45,
    hour: 13,
    classification: "customer"
  },
  {
    id: "tl-additional-services-reminder",
    path: "/api/cron/tl-additional-services-reminder",
    minute: 30,
    hour: [1, 13, 16, 19, 22],
    classification: "customer"
  },
  {
    id: "blog-jobs",
    path: "/api/cron/blog-jobs",
    minute: [0, 15, 30, 45],
    hour: "*",
    classification: "customer"
  },
  {
    id: "sms-cost-reconcile",
    path: "/api/cron/sms-cost-reconcile",
    minute: [0, 15, 30, 45],
    hour: "*",
    classification: "customer"
  },
  {
    id: "route-generator-jobs",
    path: "/api/cron/route-generator-jobs",
    minute: [0, 10, 20, 30, 40, 50],
    hour: "*",
    classification: "customer"
  },
  {
    id: "system-health-audit",
    path: "/api/cron/system-health-audit",
    minute: 0,
    hour: [2, 14],
    classification: "manual"
  }
];

/** Less-frequent automatic jobs are listed first so a full minute still runs them. */
export const MAX_JOBS_PER_TICK = 4;

function fieldMatches(field: CronField, value: number): boolean {
  if (field === "*") return true;
  if (typeof field === "number") return field === value;
  return field.includes(value);
}

export function isJobDue(job: SchedulerJob, now: Date): boolean {
  return fieldMatches(job.minute, now.getUTCMinutes()) && fieldMatches(job.hour, now.getUTCHours());
}

/** UTC minute, `YYYY-MM-DDTHH:mm`. Missed minutes are not reconstructed. */
export function slotKey(now: Date): string {
  const minute = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), 0, 0)
  );
  return minute.toISOString().slice(0, 16);
}

export function executionKey(jobId: string, slot: string): string {
  return `${jobId}:${slot}`;
}

export function jobsForTick(input: {
  now: Date;
  schedulerEnabled: boolean;
  customerJobsEnabled: boolean;
  customerCutoff: string | null;
}): SchedulerJob[] {
  if (!input.schedulerEnabled) return [];
  const customerAllowed = input.customerJobsEnabled && isValidActivationCutoff(input.customerCutoff);
  const due: SchedulerJob[] = [];
  for (const job of SCHEDULER_JOBS) {
    if (!isJobDue(job, input.now)) continue;
    if (job.classification === "manual") continue;
    if (job.classification === "customer" && !customerAllowed) continue;
    due.push(job);
  }
  const executive = due.find((job) => job.id === "executive-assistant");
  const rest = due.filter((job) => job.id !== "executive-assistant");
  const selected: SchedulerJob[] = [];
  if (executive) selected.push(executive);
  for (const job of rest) {
    if (selected.length >= MAX_JOBS_PER_TICK) break;
    selected.push(job);
  }
  return selected;
}
