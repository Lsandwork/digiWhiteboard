import { createHmac, timingSafeEqual } from "crypto";
import { getAdminSessionCookieOptions } from "@/lib/admin/session";
import { getSessionSecret } from "@/lib/admin/session-constants";

/** HttpOnly device cookie. It is not a lobby token and it is never written into HTML or JS. */
export const STAFF_DISPLAY_COOKIE = "staff_display";
export const STAFF_DISPLAY_SCOPE = "staff-display";
/** Short-lived. Refresh requires the device secret, and revocation is checked on every read. */
export const STAFF_DISPLAY_TTL_MS = 12 * 60 * 60 * 1000;

type StaffDisplayPayload = {
  v: 2;
  scope: typeof STAFF_DISPLAY_SCOPE;
  exp: number;
  eid: string;
};

function signPayload(payload: string) {
  const secret = getSessionSecret();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`staff-display.${payload}`).digest("base64url");
}

export function createStaffDisplayCredential(enrollmentId: string, nowMs = Date.now()) {
  if (typeof enrollmentId !== "string") return null;
  const eid = enrollmentId.trim();
  if (!eid) return null;
  const payload = Buffer.from(
    JSON.stringify({ v: 2, scope: STAFF_DISPLAY_SCOPE, exp: nowMs + STAFF_DISPLAY_TTL_MS, eid } satisfies StaffDisplayPayload)
  ).toString("base64url");
  const signature = signPayload(payload);
  if (!signature) return null;
  return `${payload}.${signature}`;
}

export function readStaffDisplayCredential(token: string | null | undefined, nowMs = Date.now()): StaffDisplayPayload | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = signPayload(payload);
  if (!expected) return null;
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<StaffDisplayPayload>;
    if (parsed.v !== 2 || parsed.scope !== STAFF_DISPLAY_SCOPE) return null;
    if (typeof parsed.exp !== "number" || parsed.exp <= nowMs) return null;
    if (typeof parsed.eid !== "string" || !parsed.eid.trim()) return null;
    return { v: 2, scope: STAFF_DISPLAY_SCOPE, exp: parsed.exp, eid: parsed.eid.trim() };
  } catch {
    return null;
  }
}

export function verifyStaffDisplayCredential(token: string | null | undefined, nowMs = Date.now()) {
  return readStaffDisplayCredential(token, nowMs) !== null;
}

/**
 * Host-only. The admin session uses the same shape because a Domain=.ruffops.com
 * cookie is dropped by the TV browsers that leave this board open.
 */
export function staffDisplayCookieOptions(requestHost?: string | null) {
  const shared = getAdminSessionCookieOptions(STAFF_DISPLAY_TTL_MS / 1000, requestHost);
  return {
    httpOnly: shared.httpOnly,
    sameSite: shared.sameSite,
    secure: shared.secure,
    path: shared.path,
    maxAge: shared.maxAge
  };
}

function readCookie(cookieHeader: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/** Cookie signature only. Revocation is a separate enrollment lookup. */
export function readStaffDisplayCookie(request: Request, nowMs = Date.now()) {
  return readStaffDisplayCredential(readCookie(request.headers.get("cookie") ?? "", STAFF_DISPLAY_COOKIE), nowMs);
}

export function isStaffTvUserAgent(userAgent: string | null | undefined) {
  const ua = String(userAgent ?? "");
  if (/FullyKiosk|Fully\b|HiBrowser|Hisense|VIDAA/i.test(ua)) return true;
  if (/TV Streamer|Google TV Streamer|GoogleTV|Google TV|Android TV|AndroidTV|; TV;|CrKey/i.test(ua)) return true;
  return /SMART-TV|SmartTV|SMART TV|Tizen|Web0S|WebOS|BRAVIA|AFT[A-Z0-9]|Chromecast|HbbTV|NetCast|VIZIO/i.test(ua);
}

function firstParam(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

/** Whether this document is a staff TV. This does not authorize anything by itself. */
export function isStaffTvDocument(
  params: Record<string, string | string[] | undefined>,
  userAgent?: string | null
) {
  return (
    firstParam(params.display) === "tv" ||
    firstParam(params.castMode) === "1" ||
    firstParam(params.chromecast) === "1" ||
    isStaffTvUserAgent(userAgent)
  );
}

/**
 * Remote-cast pairing is not staff-display authorization. The cookie is issued
 * only after a staff member confirms the device secret.
 */
export function shouldIssueStaffDisplayCookie(_state?: { paired?: boolean; activeScreen?: string | null }) {
  return false;
}

export function applyStaffDisplayCookie<T>(response: T, _request?: Request, _state?: { paired?: boolean; activeScreen?: string | null }) {
  return response;
}
