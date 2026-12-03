import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Unbound cookies are not issued. A TV enrolls through /api/staff/display-enroll,
 * which requires the device secret and, for an unattended board, a staff pairing code.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, error: "Staff display credentials require device enrollment." },
    { status: 410, headers: { "cache-control": "no-store" } }
  );
}
