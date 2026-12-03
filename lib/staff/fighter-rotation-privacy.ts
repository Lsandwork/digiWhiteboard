import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import { hasStaffDisplayCredential } from "@/lib/staff/staff-display-credential";
import {
  isFighterRotationNotice,
  parseFighterRotationNotice
} from "@/lib/staff/fighter-rotation-notice";

/**
 * Fighter/Rotation instructional notices carry Gingr animal ids and private
 * handling comments. Those fields stay on a validated staff session or a
 * staff-display cookie issued for that device.
 */
export function noticeCarriesFighterRotationPrivatePayload(input: {
  source?: string | null;
  title?: string | null;
  message?: string | null;
}) {
  if (isFighterRotationNotice(input)) return true;
  if (parseFighterRotationNotice(input.message)) return true;
  const source = String(input.source ?? "").trim().toLowerCase();
  const title = String(input.title ?? "").trim().toLowerCase();
  return source === "fighter_rotation" || title === "fighter / rotations";
}

/**
 * A validated staff session, or the HttpOnly staff-display cookie.
 * Origin, Referer, Sec-Fetch-*, hostname, and query parameters do not authorize.
 */
export function canRevealFighterRotationNotice(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (liveBoardAudienceFromSession(session) === "staff") return true;
  return hasStaffDisplayCredential(request);
}

/** Drop the private notice entirely when the caller is not authorized. */
export function gateFighterRotationNotice<T extends { source?: string | null; title?: string | null; message?: string | null }>(
  notice: T | null | undefined,
  allowed: boolean
): T | null {
  if (!notice) return null;
  if (!noticeCarriesFighterRotationPrivatePayload(notice)) return notice;
  return allowed ? notice : null;
}
