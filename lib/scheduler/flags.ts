/**
 * CLOUDFLARE_CRONS_ENABLED stays the master kill switch.
 * Only the exact string "true" turns scheduling on. "false", "1", "TRUE",
 * and a missing value all stay off, matching the production Worker var.
 */
export function isSchedulerEnabled(value: string | undefined | null): boolean {
  return value?.trim() === "true";
}

/** Customer-facing jobs (Ruffly sends, ETA texts, alerts) are a second opt-in. */
export function isCustomerJobsEnabled(value: string | undefined | null): boolean {
  return value?.trim() === "true";
}
