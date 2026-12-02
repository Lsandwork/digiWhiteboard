import { canAccessAdminBoard } from "@/lib/admin/permissions";
import { isDemoIdentity } from "@/lib/demo/policy";

export type LiveBoardAudience = "public" | "staff";

type BoardSession = {
  isDemo?: boolean | null;
  email?: string | null;
  role?: string | null;
};

/**
 * Staff fields require a signed-in, non-demo session that can open the staff board.
 * A missing role stays on the public projection.
 */
export function liveBoardAudienceFromSession(session: BoardSession | null | undefined): LiveBoardAudience {
  const role = session?.role?.trim() ?? "";
  if (!session || !role || isDemoIdentity(session)) return "public";
  if (!canAccessAdminBoard("staff", null, role)) return "public";
  return "staff";
}
