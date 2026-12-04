import { NextResponse } from "next/server";
import { isSchedulerEnabled } from "@/lib/scheduler/flags";
import { runScheduledTlCareSync } from "@/lib/tl-digi-board/scheduled-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isSchedulerEnabled(process.env.TL_CARE_SYNC_ONLY)) {
    return NextResponse.json({ ok: true, disabled: true });
  }

  try {
    const slot = new Date().toISOString().slice(0, 16);
    const result = await runScheduledTlCareSync(slot);
    return NextResponse.json(result, { status: result.ok ? 200 : 503 });
  } catch {
    return NextResponse.json({ ok: false, error: "Team Lead care sync unavailable." }, { status: 503 });
  }
}
