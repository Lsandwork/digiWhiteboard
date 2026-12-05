import { isAdminOrManagementLegacyRole, isTeamLeaderLegacyRole } from "@/lib/admin/permissions";
import type { AdminSession } from "@/lib/admin/session";

export function canReviewTlCare(session: AdminSession | null) {
  return Boolean(
    session?.email && !session.isDemo && !session.mustChangePassword && !session.impersonatorEmail &&
    isAdminOrManagementLegacyRole(session.role)
  );
}

export function canViewTlCare(session: AdminSession | null) {
  return canReviewTlCare(session) || Boolean(
    session?.email && !session.isDemo && !session.mustChangePassword && !session.impersonatorEmail &&
    isTeamLeaderLegacyRole(session.role)
  );
}
