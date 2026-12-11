import type { UserAccess } from "@/lib/admin/permissions";
import { hasPermission } from "@/lib/admin/permissions";

export function canViewExecutiveAssistant(
  access: UserAccess | null | undefined,
  legacyRole?: string | null
): boolean {
  if (legacyRole === "owner_admin") return true;
  if (hasPermission(access, "executive_assistant.view")) return true;
  return false;
}

export function canAskExecutiveAssistant(
  access: UserAccess | null | undefined,
  legacyRole?: string | null
): boolean {
  if (legacyRole === "owner_admin") return true;
  if (hasPermission(access, "executive_assistant.ask")) return true;
  return false;
}