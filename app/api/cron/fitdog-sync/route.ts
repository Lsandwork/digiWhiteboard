import { NextResponse } from "next/server";
import { runFitdogSync } from "@/lib/fitdog-ops/sync";
import { selectFitdogCronMode } from "@/lib/fitdog-ops/sync-guard";
import { getServiceSupabase, SERVICE_SUPABASE_CRON_TIMEOUT_MS } from "@/lib/supabase/server";
import { isAuthorizedCron } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = getServiceSupabase({ timeoutMs: SERVICE_SUPABASE_CRON_TIMEOUT_MS });
  const url = new URL(request.url);
  const mode = selectFitdogCronMode(url.searchParams.get("mode"), new Date().getUTCHours());

  const run = await runFitdogSync(supabase, {
    trigger: mode === "backfill" ? "backfill" : mode === "reconciliation" ? "reconciliation" : "cron",
    mode
  });

  return NextResponse.json({ ok: true, run });
}
