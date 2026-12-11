import {
  applyQaSubjectPrefix,
  executiveRecipientEmail,
  loadExecutiveAssistantSettings
} from "@/lib/executive-assistant/config";
import { scheduleExecutiveOutboxDrain } from "@/lib/executive-assistant/delivery";
import { maybeEnrichBriefingHints } from "@/lib/executive-assistant/enrich";
import { enqueueExecutiveOutbox, recordBriefingRun } from "@/lib/executive-assistant/outbox";
import { buildOperationalRegister } from "@/lib/executive-assistant/register";
import { shouldRunBriefingSlot, slotsToProcessNow } from "@/lib/executive-assistant/scheduler";
import { pacificWallClock, type PacificWallClock } from "@/lib/executive-assistant/pacific-schedule";
import { renderBriefingFromRegister } from "@/lib/executive-assistant/templates";
import type { ExecutiveBriefingSlot } from "@/lib/executive-assistant/types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

const SLOT_LABEL: Record<ExecutiveBriefingSlot, string> = {
  morning: "Morning (6:30 AM PT)",
  midday: "Midday (12:00 PM PT)",
  evening: "Evening (8:00 PM PT)"
};

export async function runExecutiveBriefing(
  supabase: SupabaseClient,
  slot: ExecutiveBriefingSlot,
  options?: { catchUp?: boolean; clock?: PacificWallClock }
): Promise<{ queued: boolean; outboxId?: string }> {
  const settings = await loadExecutiveAssistantSettings(supabase);
  const recipient = executiveRecipientEmail();
  if (!settings.enabled || !recipient) return { queued: false };

  const clock = options?.clock ?? pacificWallClock();
  const gate = await shouldRunBriefingSlot(supabase, slot, clock);
  if (!gate.run) return { queued: false };

  const catchUp = options?.catchUp ?? gate.catchUp;
  const register = await buildOperationalRegister(supabase);
  const hints = settings.includeGeminiEnrichment
    ? await maybeEnrichBriefingHints(register.missingExpectations)
    : register.missingExpectations;

  const mail = renderBriefingFromRegister({
    slotLabel: SLOT_LABEL[slot],
    pacificDate: clock.dateKey,
    catchUp,
    register,
    extraAgenda: hints.slice(0, 4)
  });

  const subject = applyQaSubjectPrefix(mail.subject, settings);
  const { id: outboxId } = await enqueueExecutiveOutbox(supabase, {
    idempotencyKey: gate.idempotencyKey,
    recipientEmail: recipient,
    subject,
    htmlBody: mail.html,
    textBody: mail.text,
    kind: catchUp ? "catch_up" : "briefing",
    qaLabel: settings.qaMode ? settings.qaLabel : null
  });

  await recordBriefingRun(supabase, {
    idempotencyKey: gate.idempotencyKey,
    slot,
    pacificDate: clock.dateKey,
    catchUp,
    outboxId
  });

  scheduleExecutiveOutboxDrain(supabase);
  return { queued: true, outboxId };
}

export async function runDueExecutiveBriefings(
  supabase: SupabaseClient,
  now = new Date()
): Promise<{ slots: ExecutiveBriefingSlot[]; queued: number }> {
  const slots = slotsToProcessNow(now);
  let queued = 0;
  const clock = pacificWallClock(now);
  for (const slot of slots) {
    const result = await runExecutiveBriefing(supabase, slot, { clock });
    if (result.queued) queued += 1;
  }
  return { slots, queued };
}