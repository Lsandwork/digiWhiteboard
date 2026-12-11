import { getEmailProvider } from "@/lib/integrations/email/provider";
import {
  claimPendingOutboxRows,
  markOutboxFailed,
  markOutboxSending,
  markOutboxSent
} from "@/lib/executive-assistant/outbox";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export async function drainExecutiveOutbox(supabase: SupabaseClient): Promise<{ attempted: number; sent: number }> {
  const provider = getEmailProvider();
  if (!provider.isConfigured()) {
    return { attempted: 0, sent: 0 };
  }
  const rows = await claimPendingOutboxRows(supabase);
  let sent = 0;
  for (const row of rows) {
    await markOutboxSending(supabase, row.id);
    const result = await provider.send({
      to: row.recipient_email,
      subject: row.subject,
      html: row.html_body,
      text: row.text_body,
      purpose: "transactional"
    });
    if (result.ok) {
      await markOutboxSent(supabase, row.id, result.providerMessageId);
      sent += 1;
    } else {
      await markOutboxFailed(supabase, row.id, row.attempt_count ?? 0, result.error ?? "send failed");
    }
  }
  return { attempted: rows.length, sent };
}