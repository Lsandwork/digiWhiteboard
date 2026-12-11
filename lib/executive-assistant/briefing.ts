import {
  applyQaSubjectPrefix,
  executiveRecipientEmail,
  loadExecutiveAssistantSettings
} from "@/lib/executive-assistant/config";
import { drainExecutiveOutbox } from "@/lib/executive-assistant/delivery";
import { maybeEnrichBriefingHints } from "@/lib/executive-assistant/enrich";
import { enqueueExecutiveOutbox, hasBriefingRun, recordBriefingRun } from "@/lib/executive-assistant/outbox";
import {
  briefingIdempotencyKey,
  pacificWallClock,
  type PacificWallClock
} from "@/lib/executive-assistant/pacific-schedule";
import { buildManagementSnapshot } from "@/lib/executive-assistant/snapshot";
import { renderBriefingEmail } from "@/lib/executive-assistant/templates";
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
  if (!executiveAssistantEnabled(settings, recipient)) return { queued: false };

  const clock = options?.clock ?? pacificWallClock();
  const catchUp = Boolean(options?.catchUp);
  const idempotencyKey = briefingIdempotencyKey(slot, clock.dateKey, catchUp);
  if (await hasBriefingRun(supabase, idempotencyKey)) return { queued: false };

  const snapshot = await buildManagementSnapshot(supabase);
  const enrichment = settings.includeGeminiEnrichment
    ? await maybeEnrichBriefingHints(snapshot.patternHints)
    : snapshot.patternHints;

  const mail = renderBriefingEmail({
    slotLabel: SLOT_LABEL[slot],
    pacificDate: clock.dateKey,
    catchUp,
    sections: [
      {
        heading: "Support & requests",
        lines: [
          `${snapshot.openSupportCount} open support items`,
          ...snapshot.urgentSupport
        ].filter(Boolean)
      },
      {
        heading: "Team Log",
        lines: [`${snapshot.openTeamLog} open entries`, ...snapshot.criticalTeamLog]
      },
      {
        heading: "Follow-ups & issues",
        lines: [
          `${snapshot.openFollowUps} owner follow-ups open`,
          `${snapshot.openActiveIssues} active issues`,
          ...snapshot.criticalIssues
        ]
      },
      {
        heading: "Fitdog ops alerts",
        lines: [`${snapshot.fitdogOpenAlerts} open alerts`, ...snapshot.fitdogUrgent]
      }
    ],
    agendaHints: [...snapshot.agendaHints, ...enrichment.slice(0, 3)]
  });

  const subject = applyQaSubjectPrefix(mail.subject, settings);
  const { id: outboxId } = await enqueueExecutiveOutbox(supabase, {
    idempotencyKey,
    recipientEmail: recipient!,
    subject,
    htmlBody: mail.html,
    textBody: mail.text,
    kind: catchUp ? "catch_up" : "briefing",
    qaLabel: settings.qaMode ? settings.qaLabel : null
  });

  await recordBriefingRun(supabase, {
    idempotencyKey,
    slot,
    pacificDate: clock.dateKey,
    catchUp,
    outboxId
  });

  await drainExecutiveOutbox(supabase);
  return { queued: true, outboxId };
}

function executiveAssistantEnabled(
  settings: Awaited<ReturnType<typeof loadExecutiveAssistantSettings>>,
  recipient: string | null
): boolean {
  return settings.enabled && Boolean(recipient);
}

export async function runDueExecutiveBriefings(
  supabase: SupabaseClient,
  now = new Date()
): Promise<{ slots: ExecutiveBriefingSlot[]; queued: number }> {
  const { slotsDueNow } = await import("@/lib/executive-assistant/pacific-schedule");
  const slots = slotsDueNow(now);
  let queued = 0;
  for (const slot of slots) {
    const result = await runExecutiveBriefing(supabase, slot);
    if (result.queued) queued += 1;
  }
  return { slots, queued };
}