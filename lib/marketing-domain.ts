/**
 * Marketing Management Dashboard custom domain (marketing.ruffops.com).
 *
 * This host is the authenticated marketing board entry point (CAST-TV, media,
 * apps hub). Root `/` sends visitors to admin login with a marketing-board deep
 * link. It is intentionally separate from the public company site on
 * ruffops.com / www.ruffops.com (/ruffops-site).
 */

import { isAdminDashboardPath } from "@/lib/admin/admin-paths";

export const MARKETING_HOSTNAME = "marketing.ruffops.com";
export const MARKETING_LOGIN_REDIRECT_PATH =
  "/admin/login?next=%2Fadmin%3Fboard%3Dmarketing%26tab%3Dcast_tv";

/** Lowercase a Host header / hostname and strip any dev port (e.g. ":3000"). */
export function normalizeHostname(host: string | null | undefined): string {
  if (!host) return "";
  return host.trim().toLowerCase().split(":", 1)[0];
}

export function isMarketingDashboardHostname(host: string | null | undefined): boolean {
  const hostname = normalizeHostname(host);
  return hostname === MARKETING_HOSTNAME || hostname === `www.${MARKETING_HOSTNAME}`;
}

/**
 * True only for marketing.ruffops.com requesting the site root.
 * Only "/" redirects — /admin/login, /api/*, and static assets stay intact.
 */
export function shouldRedirectMarketingRootToLogin(
  host: string | null | undefined,
  pathname: string
): boolean {
  if (pathname !== "/") return false;
  return isMarketingDashboardHostname(host);
}

/**
 * On marketing.ruffops.com, bare /admin defaults to the marketing board so CAST-TV
 * and media tools are the landing surface (not the staff whiteboard).
 *
 * Only applies when no board was chosen — explicit board query params are kept so
 * marketing accounts can open staff-board tabs without redirect loops.
 */
export function shouldForceMarketingAdminBoard(
  host: string | null | undefined,
  pathname: string,
  board: string | null
): boolean {
  if (!isMarketingDashboardHostname(host)) return false;
  if (!isAdminDashboardPath(pathname)) return false;
  return !board || !board.trim();
}