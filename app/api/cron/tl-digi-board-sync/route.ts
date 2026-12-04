import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getTlDigiBoardSnapshot } from "@/lib/tl-digi-board/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const slot = request.headers.get("x-ruffops-scheduled-slot") ?? new Date().toISOString().slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot)) {
      return NextResponse.json({ ok: false, error: "Invalid schedule slot." }, { status: 400 });
    }
    const snapshot = await getTlDigiBoardSnapshot(getServiceSupabase({ timeoutMs: 8_000 }), {
      scheduledSlot: slot + ":00.000Z"
    });
    const ok = snapshot.meta.gingrSyncHealth === "live";
    return NextResponse.json({
      ok,
      health: snapshot.meta.gingrSyncHealth,
      lastSuccessfulSyncAt: snapshot.meta.lastSuccessfulSyncAt,
      lastAttemptAt: snapshot.meta.lastAttemptAt
    }, { status: ok ? 200 : 503 });
  } catch {
    return NextResponse.json({ ok: false, error: "Team Lead care sync unavailable." }, { status: 503 });
  }
}
