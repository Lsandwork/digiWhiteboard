import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { drainExecutiveOutbox } from "@/lib/executive-assistant/delivery";
import { runDueExecutiveBriefings } from "@/lib/executive-assistant/briefing";
import { getServiceSupabase, SERVICE_SUPABASE_CRON_TIMEOUT_MS } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const supabase = getServiceSupabase({ timeoutMs: SERVICE_SUPABASE_CRON_TIMEOUT_MS });
    const briefings = await runDueExecutiveBriefings(supabase);
    const delivery = await drainExecutiveOutbox(supabase);
    return NextResponse.json({ ok: true, briefings, delivery });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Executive assistant cron failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}