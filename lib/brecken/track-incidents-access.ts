import type { AdminSession } from "@/lib/admin/session";
import { hasPermission } from "@/lib/admin/permissions";
import { getUserAccess } from "@/lib/admin/user-access";
import type { getServiceSupabase } from "@/lib/supabase/server";

type Db = ReturnType<typeof getServiceSupabase>;

/** Same view rules as `requireTrackIncidentsAccess` on GET /api/admin/track-incidents. */
export async function canViewTrackIncidents(db: Db, session: AdminSession): Promise<boolean> {
  const access = await getUserAccess(db, session.adminUserId, session.role, session.email);
  return (
    hasPermission(access, "view_track_incidents") ||
    hasPermission(access, "manage_track_incidents") ||
    session.role === "owner_admin" ||
    session.role === "manager_admin" ||
    session.role === "admin" ||
    session.role === "management" ||
    session.role === "assistant_manager"
  );
}