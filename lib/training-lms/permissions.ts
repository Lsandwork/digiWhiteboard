import type { EngagementPermission } from "@/lib/team-engagement/permissions";
import type { EngagementActor } from "@/lib/team-engagement/types";

export function canViewTrainingLms(actor: EngagementActor): boolean {
  return actor.permissions.includes("engagement.participate");
}

export function canManageTrainingLms(actor: EngagementActor): boolean {
  return Boolean(actor.tier) && actor.permissions.includes("engagement.manage_team");
}

export function canExportTrainingLms(actor: EngagementActor): boolean {
  return (
    Boolean(actor.tier) &&
    actor.permissions.includes("engagement.view_analytics") &&
    actor.permissions.includes("engagement.export")
  );
}

export function assertTrainingPermission(
  actor: EngagementActor,
  mode: "view" | "manage" | "export"
): { ok: true } | { ok: false; message: string } {
  if (actor.impersonated && mode !== "view") {
    return { ok: false, message: "Training management is disabled while impersonating." };
  }
  const allowed =
    mode === "view"
      ? canViewTrainingLms(actor)
      : mode === "manage"
        ? canManageTrainingLms(actor)
        : canExportTrainingLms(actor);
  if (!allowed) {
    return { ok: false, message: "You do not have access to this training action." };
  }
  return { ok: true };
}

export function moduleMatchesAssignee(
  module: { target_roles: string[]; target_departments: string[]; status: string },
  assignee: { legacyRole: string; departments: string[] }
) {
  if (module.status !== "published") return false;
  const roles = module.target_roles ?? [];
  const departments = module.target_departments ?? [];
  if (!roles.length && !departments.length) return true;
  if (roles.length && roles.includes(assignee.legacyRole)) return true;
  if (departments.length && assignee.departments.some((d) => departments.includes(d))) return true;
  return false;
}

export function trainingPermissionsForDocs(): EngagementPermission[] {
  return ["engagement.participate", "engagement.manage_team", "engagement.view_analytics", "engagement.export"];
}