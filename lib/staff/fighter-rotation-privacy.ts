import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import { getLobbyDisplayToken } from "@/lib/lobby/auth";
import {
  isFighterRotationNotice,
  parseFighterRotationNotice
} from "@/lib/staff/fighter-rotation-notice";

/**
 * Fighter/Rotation instructional notices carry Gingr animal ids and private
 * handling comments. Those fields stay on the staff display channel only.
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
 * Staff session, a configured display token, or a same-origin staff-board
 * fetch may reveal the structured FRNOTICE. Raw signed-out API clients may not.
 */
export function canRevealFighterRotationNotice(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (liveBoardAudienceFromSession(session) === "staff") return true;

  const requiredToken = getLobbyDisplayToken();
  if (requiredToken) {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get("token")?.trim();
    const headerToken = request.headers.get("x-lobby-display-token")?.trim();
    if (queryToken === requiredToken || headerToken === requiredToken) return true;
  }

  const site = String(request.headers.get("sec-fetch-site") ?? "").toLowerCase();
  const dest = String(request.headers.get("sec-fetch-dest") ?? "").toLowerCase();
  // Browser fetch() from the staff board uses same-origin + dest empty.
  if (site === "same-origin" && (dest === "empty" || dest === "")) return true;

  return false;
}

/** Drop the private notice entirely when the caller is not on the staff channel. */
export function gateFighterRotationNotice<T extends { source?: string | null; title?: string | null; message?: string | null }>(
  notice: T | null | undefined,
  allowed: boolean
): T | null {
  if (!notice) return null;
  if (!noticeCarriesFighterRotationPrivatePayload(notice)) return notice;
  return allowed ? notice : null;
}
