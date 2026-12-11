import { getEmailProvider } from "@/lib/integrations/email/provider";
import {
  claimExecutiveOutboxBatch,
  markOutboxFailed,
  markOutboxProviderAccepted
} from "@/lib/executive-assistant/outbox";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

/** Sends claimed rows only. Provider accept ≠ inbox delivery (webhook sets delivered). */
export async function drainExecutiveOutbox(supabase: SupabaseClient): Promise<{ attempted: number; accepted: number }> {
  const provider = getEmailProvider();
  if (!provider.isConfigured()) {
    return { attempted: 0, accepted: 0 };
  }
  const rows = await claimExecutiveOutboxBatch(supabase);
  let accepted = 0;
  for (const row of rows) {
    const ambiguousOk = await provider.send({
      to: row.recipient_email,
      subject: row.subject,
      html: row.html_body,
      text: row.text_body,
      purpose: "transactional"
    });
    if (ambiguousOk.ok) {
      await markOutboxProviderAccepted(supabase, row.id, ambiguousOk.providerMessageId);
      accepted += 1;
    } else if (ambiguousOk.error?.toLowerCase().includes("duplicate")) {
      await markOutboxProviderAccepted(supabase, row.id);
      accepted += 1;
    } else {
      await markOutboxFailed(supabase, row.id, row.attempt_count ?? 0, ambiguousOk.error ?? "send failed");
    }
  }
  return { attempted: rows.length, accepted };
}

export function scheduleExecutiveOutboxDrain(supabase: SupabaseClient): void {
  void drainExecutiveOutbox(supabase).catch((error) => {
    console.error("Executive outbox drain failed", error);
  });
}