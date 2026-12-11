import {
  applyQaSubjectPrefix,
  executiveRecipientEmail,
  loadExecutiveAssistantSettings
} from "@/lib/executive-assistant/config";
import { drainExecutiveOutbox } from "@/lib/executive-assistant/delivery";
import { enqueueExecutiveOutbox } from "@/lib/executive-assistant/outbox";
import { renderEventEmail } from "@/lib/executive-assistant/templates";
import type { ExecutiveEventPayload } from "@/lib/executive-assistant/types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

/**
 * Deterministic executive event email. Critical/urgent items skip AI enrichment by design.
 * Fire-and-forget wrapper logs failures without breaking primary workflows.
 */
export function queueExecutiveEventEmailFireAndForget(
  supabase: SupabaseClient,
  payload: ExecutiveEventPayload
): void {
  void queueExecutiveEventEmail(supabase, payload).catch((error) => {
    console.error("Executive assistant event enqueue failed", error);
  });
}

export async function queueExecutiveEventEmail(
  supabase: SupabaseClient,
  payload: ExecutiveEventPayload
): Promise<{ queued: boolean }> {
  const settings = await loadExecutiveAssistantSettings(supabase);
  const recipient = executiveRecipientEmail();
  if (!settings.enabled || !recipient) return { queued: false };

  const mail = renderEventEmail({
    title: payload.title,
    body: payload.body,
    adminPath: payload.adminPath,
    urgent: payload.urgent
  });
  const subject = applyQaSubjectPrefix(mail.subject, settings);
  const idempotencyKey = `event:${payload.dedupeKey}`;

  await enqueueExecutiveOutbox(supabase, {
    idempotencyKey,
    recipientEmail: recipient,
    subject,
    htmlBody: mail.html,
    textBody: mail.text,
    kind: "event",
    sourceEventType: payload.eventType,
    sourceId: payload.sourceId ?? null,
    qaLabel: settings.qaMode ? settings.qaLabel : null
  });

  await drainExecutiveOutbox(supabase);
  return { queued: true };
}