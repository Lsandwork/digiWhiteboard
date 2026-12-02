/**
 * One Cloudflare Cron Trigger fans out to existing job routes.
 * Workers Free allows 5 cron triggers per account, so this catalog
 * shares a single every-minute trigger. A job runs only when the current
 * UTC minute matches. Missed minutes are not replayed.
 *
 * Jobs that text, email, or create reservations stay out of the automatic
 * set. Turning the scheduler on must not contact customers.
 */

export type CronField = "*" | number | number[];

export type ScheduledJob = {
  id: string;
  path: string;
  minute: CronField;
  hour: CronField;
  /** Included in the automatic dispatcher. */
  runAutomatically: boolean;
  /** Held back because the route can message a person or create a booking. */
  heldBecause: string | null;
};

export const SCHEDULED_JOBS: ScheduledJob[] = [
  {
    id: "live-fleet-sync",
    path: "/api/cron/live-fleet-sync",
    minute: "*",
    hour: "*",
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "tl-digi-board-sync",
    path: "/api/cron/tl-digi-board-sync",
    minute: "*",
    hour: "*",
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "webhook-reconcile",
    path: "/api/cron/webhook-reconcile",
    minute: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55],
    hour: "*",
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "cast-display-schedule",
    path: "/api/cron/cast-display-schedule",
    minute: [0, 15, 30, 45],
    hour: "*",
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "my-shift-facility-feed",
    path: "/api/cron/my-shift-facility-feed",
    minute: 0,
    hour: "*",
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "system-health-audit",
    path: "/api/cron/system-health-audit",
    minute: 0,
    hour: [2, 14],
    runAutomatically: false,
    heldBecause: "Unattended auto-fix can hide dogs. Run it from the admin screen."
  },
  {
    id: "track-incidents-sync",
    path: "/api/cron/track-incidents-sync",
    minute: 5,
    hour: [12, 13],
    runAutomatically: true,
    heldBecause: null
  },
  {
    id: "fitdog-sync",
    path: "/api/cron/fitdog-sync",
    minute: [0, 8, 16, 24, 32, 40, 48, 56],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Payment sync can notify people and the Fitdog login is failing closed."
  },
  {
    id: "daily-reminders",
    path: "/api/cron/daily-reminders",
    minute: 0,
    hour: 13,
    runAutomatically: false,
    heldBecause: "Sends staff reminders."
  },
  {
    id: "walk-board-reminders",
    path: "/api/cron/walk-board-reminders",
    minute: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Sends walk-board reminders."
  },
  {
    id: "vip-rebook-alerts",
    path: "/api/cron/vip-rebook-alerts",
    minute: 30,
    hour: 13,
    runAutomatically: false,
    heldBecause: "Sends rebook alerts."
  },
  {
    id: "vip-auto-book-directory",
    path: "/api/cron/vip-auto-book-directory",
    minute: 15,
    hour: 13,
    runAutomatically: false,
    heldBecause: "Feeds VIP auto-book."
  },
  {
    id: "route-eta-alerts",
    path: "/api/cron/route-eta-alerts",
    minute: "*",
    hour: "*",
    runAutomatically: false,
    heldBecause: "Sends owner ETA texts."
  },
  {
    id: "ruffly-jobs",
    path: "/api/cron/ruffly-jobs",
    minute: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Drains a queue that can send SMS and email."
  },
  {
    id: "heat-alert",
    path: "/api/cron/heat-alert",
    minute: [0, 15, 30, 45],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Can text a super admin."
  },
  {
    id: "tl-additional-services-reminder",
    path: "/api/cron/tl-additional-services-reminder",
    minute: 30,
    hour: [1, 13, 16, 19, 22],
    runAutomatically: false,
    heldBecause: "Sends additional-service reminders."
  },
  {
    id: "blog-jobs",
    path: "/api/cron/blog-jobs",
    minute: [0, 15, 30, 45],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Can publish externally."
  },
  {
    id: "sms-cost-reconcile",
    path: "/api/cron/sms-cost-reconcile",
    minute: [0, 15, 30, 45],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Cost thresholds can send an alert."
  },
  {
    id: "route-generator-jobs",
    path: "/api/cron/route-generator-jobs",
    minute: [0, 10, 20, 30, 40, 50],
    hour: "*",
    runAutomatically: false,
    heldBecause: "Route jobs can fan out operational side effects."
  },
  {
    id: "ruffly-reconcile",
    path: "/api/cron/ruffly-reconcile",
    minute: 15,
    hour: [0, 6, 12, 18],
    runAutomatically: false,
    heldBecause: "Reconcile can enqueue customer messages."
  },
  {
    id: "vip-gingr-last-booked",
    path: "/api/cron/vip-gingr-last-booked",
    minute: 45,
    hour: 13,
    runAutomatically: false,
    heldBecause: "Tied to VIP booking sync."
  }
];

/** Workers Free account cap. This Worker uses one of them. */
export const CLOUDFLARE_FREE_CRON_TRIGGER_LIMIT = 5;
export const CLOUDFLARE_DISPATCH_CRON = "* * * * *";

function fieldMatches(field: CronField, value: number) {
  if (field === "*") return true;
  if (typeof field === "number") return field === value;
  return field.includes(value);
}

export function isJobDue(job: ScheduledJob, now: Date) {
  return fieldMatches(job.minute, now.getUTCMinutes()) && fieldMatches(job.hour, now.getUTCHours());
}

export function slotKey(now: Date) {
  const minute = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes()));
  return minute.toISOString().slice(0, 16);
}

/** Current UTC minute only. No catch-up of minutes missed since the scheduler stopped. */
export function jobsDueAt(now: Date) {
  return SCHEDULED_JOBS.filter((job) => job.runAutomatically && isJobDue(job, now));
}

export function heldJobs() {
  return SCHEDULED_JOBS.filter((job) => !job.runAutomatically);
}
