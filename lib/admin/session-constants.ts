export const ADMIN_SESSION_COOKIE = "fitdog_admin_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Session HMAC key. Production must set ADMIN_SESSION_SECRET.
 * There is no hard-coded or password fallback: a missing secret cannot sign or validate a session.
 */
export function getSessionSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET?.trim();
  return secret || null;
}
