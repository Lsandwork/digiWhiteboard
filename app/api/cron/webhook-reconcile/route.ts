import { NextResponse } from "next/server";
import { runWebhookMaintenance } from "@/lib/gingr-webhook-reconcile";
import { isAuthorizedCron } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Bounded maintenance: acknowledge unsigned noise webhooks, reapply only
 * recent failed checkouts, and close Fitdog sync rows left "running".
 * Does not text, email, or call Gingr.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runWebhookMaintenance();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook reconcile failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
