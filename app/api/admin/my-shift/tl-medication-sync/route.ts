import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import {
  accessFromLegacyRole,
  hasPermission
} from "@/lib/admin/permissions";
import { awaitTlDigiBoardMedicationSyncForMyShift } from "@/lib/ops-command-center/my-shift-tl-board";

export const dynamic = "force-dynamic";
/** Same budget as TL Gingr sync + persist (`TL_GINGR_SYNC_BUDGET_MS`). */
export const maxDuration = 60;

async function requireMyShiftAccess(request: Request) {
  if (!isAdminRequest(request)) return { error: unauthorizedAdminResponse() };
  const session = getAdminSessionFromRequest(request);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const access = accessFromLegacyRole(session.adminUserId ?? null, session.email, session.role);
  const canView =
    hasPermission(access, "view_my_shift") ||
    hasPermission(access, "view_ops_command_center") ||
    hasPermission(access, "view_admin_panel");
  if (!canView) return { error: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  return { session };
}

/**
 * Await a full TL medication Gingr sync (same code path as cron / TL TV background refresh).
 * Used when preview/prod scheduler is off and My Shift must not rely on fire-and-forget `after()`.
 */
export async function POST(request: Request) {
  const gate = await requireMyShiftAccess(request);
  if ("error" in gate) return gate.error;

  try {
    const result = await awaitTlDigiBoardMedicationSyncForMyShift();
    return NextResponse.json(
      {
        ok: result.ok,
        lastSuccessfulSyncAt: result.lastSuccessfulSyncAt,
        lastAttemptAt: result.lastAttemptAt,
        gingrSyncHealth: result.gingrSyncHealth,
        medicationsHealth: result.medicationsHealth,
        lastError: result.lastError,
        medicationCount: result.medicationCount,
        remaining: result.remaining
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "TL medication sync failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}