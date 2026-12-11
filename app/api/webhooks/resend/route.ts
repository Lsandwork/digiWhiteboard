import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Marks outbox rows failed when Resend reports delivery issues. Optional: set RESEND_WEBHOOK_SECRET. */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (secret) {
    const header = request.headers.get("x-resend-signature") ?? request.headers.get("authorization") ?? "";
    if (header !== secret && header !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
  }

  const payload = (await request.json().catch(() => ({}))) as {
    type?: string;
    data?: { email_id?: string };
  };
  const providerId = payload.data?.email_id;
  if (!providerId) return NextResponse.json({ ok: true, ignored: true });

  if (payload.type === "email.bounced" || payload.type === "email.complained" || payload.type === "email.failed") {
    const supabase = getServiceSupabase();
    await supabase
      .from("executive_assistant_outbox")
      .update({
        status: "failed",
        last_error: payload.type,
        updated_at: new Date().toISOString()
      })
      .eq("provider_message_id", providerId);
  }

  return NextResponse.json({ ok: true });
}