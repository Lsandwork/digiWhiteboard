/** API-layer read-only boundary: executive assistant routes must never perform these mutations. */
export const EXECUTIVE_ASSISTANT_FORBIDDEN_ACTIONS = new Set([
  "resolve_active_issue",
  "close_active_issue",
  "resolve_owner_follow_up",
  "close_owner_follow_up",
  "resolve_shift_log",
  "close_management_report",
  "update_management_report",
  "send_email",
  "send_push",
  "approve_write_up",
  "auto_close"
]);

export function assertExecutiveReadOnlyAction(action: string): void {
  const normalized = action.trim().toLowerCase();
  if (EXECUTIVE_ASSISTANT_FORBIDDEN_ACTIONS.has(normalized)) {
    throw new ExecutiveReadOnlyViolationError(`Action "${action}" is not permitted for the executive assistant.`);
  }
}

export class ExecutiveReadOnlyViolationError extends Error {
  readonly httpStatus = 403;
  constructor(message: string) {
    super(message);
    this.name = "ExecutiveReadOnlyViolationError";
  }
}