import { createHmac, timingSafeEqual } from "crypto";
import type { NextResponse } from "next/server";
import { getAdminSessionCookieOptions } from "@/lib/admin/session";
import { getSessionSecret } from "@/lib/admin/session-constants";

/** HttpOnly device cookie. It is not a lobby token and it is never written into HTML or JS. */
export const STAFF_DISPLAY_COOKIE = "staff_display";
export const STAFF_DISPLAY_SCOPE = "staff-display";
export const STAFF_DISPLAY_TTL_MS = 180 * 24 * 60 * 60 * 1000;

type StaffDisplayPayload = {
  v: 1;
  scope: typeof STAFF_DISPLAY_SCOPE;
  exp: number;
};

function signPayload(payload: string) {
  const secret = getSessionSecret();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`staff-display.${payload}`).digest("base64url");
}

export function createStaffDisplayCredential(nowMs = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, scope: STAFF_DISPLAY_SCOPE, exp: nowMs + STAFF_DISPLAY_TTL_MS } satisfies StaffDisplayPayload)
  ).toString("base64url");
  const signature = signPayload(payload);
  if (!signature) return null;
  return `${payload}.${signature}`;
}

export function verifyStaffDisplayCredential(token: string | null | undefined, nowMs = Date.now()) {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = signPayload(payload);
  if (!expected) return false;
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<StaffDisplayPayload>;
    return parsed.v === 1 && parsed.scope === STAFF_DISPLAY_SCOPE && typeof parsed.exp === "number" && parsed.exp > nowMs;
  } catch {
    return false;
  }
}

/** Installed staff TVs only. A row created by this request does not qualify. */
export const STAFF_DISPLAY_INSTALL_MIN_AGE_MS = 24 * 60 * 60 * 1000;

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

/**
 * The display row must already be a staff whiteboard, and it must have been
 * created at least a day ago. Lobby rows, new rows, and this request's
 * display type do not qualify. The device id is not accepted from the query string.
 */
export function isEstablishedStaffDisplayDevice(
  device: { displayType?: string | null; createdAt?: string | null } | null | undefined,
  nowMs = Date.now()
) {
  if (!device || device.displayType !== "staff_whiteboard") return false;
  const createdAt = Date.parse(String(device.createdAt ?? ""));
  if (!Number.isFinite(createdAt)) return false;
  return nowMs - createdAt >= STAFF_DISPLAY_INSTALL_MIN_AGE_MS;
}

export function shouldIssueInstalledStaffDisplayCookie(
  input: {
    displayType?: string | null;
    route?: string | null;
    installed?: { displayType?: string | null; createdAt?: string | null } | null;
  },
  nowMs = Date.now()
) {
  const path = String(input.route ?? "").split("?")[0] || "/";
  if (input.displayType !== "staff_whiteboard" || path !== "/") return false;
  return isEstablishedStaffDisplayDevice(input.installed, nowMs);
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

/** The credential is accepted only from its HttpOnly cookie. */
export function hasStaffDisplayCredential(request: Request, nowMs = Date.now()) {
  return verifyStaffDisplayCredential(readCookie(request.headers.get("cookie") ?? "", STAFF_DISPLAY_COOKIE), nowMs);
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

/** A paired remote-cast receiver on the staff screen. Lobby screens and unpaired receivers are not staff displays. */
export function shouldIssueStaffDisplayCookie(state: { paired?: boolean; activeScreen?: string | null }) {
  return state.paired === true && state.activeScreen === "staff";
}

export function applyStaffDisplayCookie(
  response: NextResponse,
  request: Request,
  state: { paired?: boolean; activeScreen?: string | null }
) {
  if (!shouldIssueStaffDisplayCookie(state)) return response;
  const token = createStaffDisplayCredential();
  if (!token) return response;
  response.cookies.set(STAFF_DISPLAY_COOKIE, token, staffDisplayCookieOptions(request.headers.get("host")));
  return response;
}
