/** Canonical Fitdog employee Digi-Board portal (cast links, SMS, training, admin URLs). */
export const CANONICAL_PRODUCTION_SITE_URL = "https://fitdog.ruffops.com";

/**
 * Legacy staff host — still valid for Ruffly embeds, scheduler dispatch, and bookmarks
 * until every integration points at {@link CANONICAL_PRODUCTION_SITE_URL}.
 */
export const STAFF_PORTAL_ALIAS_SITE_URL = "https://staff.ruffops.com";

/**
 * Normalize a configured site URL.
 * Remaps the legacy Vercel preview hostname so cast/TV builders never advertise
 * fitdog-gingr-status-board.vercel.app in production.
 */
export function resolvePublicSiteUrl(raw?: string | null): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;

  try {
    const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const url = new URL(withProtocol);
    const host = url.hostname.toLowerCase();
    if (
      host === "fitdog-gingr-status-board.vercel.app" ||
      host === "fitdog-gingr-status-board-git-main.vercel.app"
    ) {
      return CANONICAL_PRODUCTION_SITE_URL;
    }
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * Public site origin for links in SMS, owner tracking, cast URLs, and server email.
 * Production runs on Cloudflare Workers — set `NEXT_PUBLIC_SITE_URL` in the Workers
 * Builds environment (compile-time). Do not rely on `VERCEL_URL` in production.
 */
export function getPublicSiteUrl() {
  return resolvePublicSiteUrl(process.env.NEXT_PUBLIC_SITE_URL) || CANONICAL_PRODUCTION_SITE_URL;
}