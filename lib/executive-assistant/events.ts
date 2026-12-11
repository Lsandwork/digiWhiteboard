import {
  applyQaSubjectPrefix,
  executiveRecipientEmail,
  loadExecutiveAssistantSettings
} from "@/lib/executive-assistant/config";
import { scheduleExecutiveOutboxDrain } from "@/lib/executive-assistant/delivery";
import { enqueueExecutiveOutbox } from "@/lib/executive-assistant/outbox";
import { renderEventEmail } from "@/lib/executive-assistant/templates";
import type { ExecutiveEventPayload } from "@/lib/executive-assistant/types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

/**
 * Mandatory path: await durable outbox insert before returning success to the caller.
 * Resend failures are retried asynchronously via outbox drain.
 */
export async function persistExecutiveEventEmail(
  supabase: SupabaseClient,
  payload: ExecutiveEventPayload
): Promise<{ queued: boolean; outboxId?: string }> {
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

  const { id } = await enqueueExecutiveOutbox(supabase, {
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

  scheduleExecutiveOutboxDrain(supabase);
  return { queued: true, outboxId: id };
}

/** @deprecated use persistExecutiveEventEmail — kept for non-critical callers */
export async function queueExecutiveEventEmail(
  supabase: SupabaseClient,
  payload: ExecutiveEventPayload
): Promise<{ queued: boolean }> {
  return persistExecutiveEventEmail(supabase, payload);
}