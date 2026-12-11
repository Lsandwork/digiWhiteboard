import { NextResponse } from "next/server";
import { getAdminAuthReadiness, PREVIEW_AUTH_SETUP_DOC } from "@/lib/admin/auth-readiness";

export const dynamic = "force-dynamic";

/** Public preflight probe — configured/not-configured only; no secrets. */
export async function GET() {
  const readiness = getAdminAuthReadiness();
  const isPreview = readiness.environment === "preview";
  return NextResponse.json(
    {
      ok: readiness.loginReady,
      ...readiness,
      ...(isPreview && !readiness.loginReady ? { setupDoc: PREVIEW_AUTH_SETUP_DOC } : {})
    },
    { headers: { "cache-control": "no-store" } }
  );
}