/** Roles that may see engineering / API diagnostics on My Shift care panels. */
const ADMIN_DIAGNOSTIC_ROLES = new Set([
  "super_admin",
  "admin",
  "owner_admin",
  "engineering_admin"
]);

export function myShiftShowsAdminDiagnostics(roleKey: string | null | undefined): boolean {
  if (!roleKey) return false;
  return ADMIN_DIAGNOSTIC_ROLES.has(roleKey);
}

export function staffCarePanelMessage(
  diagnostic: string | null | undefined,
  roleKey: string | null | undefined
): string | null {
  if (!diagnostic) return null;
  if (myShiftShowsAdminDiagnostics(roleKey)) return diagnostic;
  if (/GINGR_API_KEY|not configured on this environment/i.test(diagnostic)) {
    return "Live Gingr connection is not available in this environment. Ask a manager or use the Gingr app for allergy and feeding details.";
  }
  if (/rate limit/i.test(diagnostic)) {
    return "Gingr is temporarily busy. This list will refresh automatically.";
  }
  if (/Partner API|HTTP \d|get_[a-z_]+/i.test(diagnostic)) {
    return "Scheduled feeding details are not available in My Shift yet. Use Gingr Feeding Report for authoritative meal logging.";
  }
  if (/over 24 hours|stale|out of date|unavailable/i.test(diagnostic)) {
    return diagnostic
      .replace(/Verify due counts in Live Ops before relying on badges here\./i, "Confirm counts in Gingr or Team Lead board if unsure.")
      .replace(/TL board Gingr sync/i, "Gingr sync")
      .replace(/Last Gingr floor sync is stale/i, "Dog list may be out of date");
  }
  return diagnostic;
}