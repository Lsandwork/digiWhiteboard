import { runInWorkerBackground } from "@/lib/cloudflare/request-background";
import { getEmailProvider } from "@/lib/integrations/email/provider";
import { classifyProviderSendResult } from "@/lib/executive-assistant/delivery-logic";
import {
  claimExecutiveOutboxBatch,
  ExecutiveOutboxClaimUnavailableError,
  markOutboxFailed,
  markOutboxProviderAccepted,
  releaseOutboxClaimWithoutSend
} from "@/lib/executive-assistant/outbox";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export type OutboxDrainResult = {
  attempted: number;
  accepted: number;
  claimBlocked?: boolean;
  interrupted?: number;
};

/** Sends claimed rows only. Provider accept ≠ inbox delivery (webhook sets delivered). */
export async function drainExecutiveOutbox(supabase: SupabaseClient): Promise<OutboxDrainResult> {
  const provider = getEmailProvider();
  if (!provider.isConfigured()) {
    return { attempted: 0, accepted: 0 };
  }

  let rows;
  try {
    rows = await claimExecutiveOutboxBatch(supabase);
  } catch (error) {
    if (error instanceof ExecutiveOutboxClaimUnavailableError) {
      return { attempted: 0, accepted: 0, claimBlocked: true };
    }
    throw error;
  }

  let accepted = 0;
  let interrupted = 0;

  for (const row of rows) {
    if (!row.claim_token) {
      interrupted += 1;
      continue;
    }

    let sendResult;
    try {
      sendResult = await provider.send({
        to: row.recipient_email,
        subject: row.subject,
        html: row.html_body,
        text: row.text_body,
        purpose: "transactional",
        idempotencyKey: row.idempotency_key
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "provider send threw";
      const finalized = await markOutboxFailed(
        supabase,
        row.id,
        row.claim_token,
        row.claim_expires_at,
        row.attempt_count ?? 0,
        message
      );
      if (!finalized) interrupted += 1;
      continue;
    }

    const disposition = classifyProviderSendResult(sendResult);
    if (disposition.disposition === "provider_accepted") {
      const finalized = await markOutboxProviderAccepted(
        supabase,
        row.id,
        row.claim_token,
        row.claim_expires_at,
        disposition.providerMessageId
      );
      if (finalized) accepted += 1;
      else interrupted += 1;
    } else if (disposition.disposition === "ambiguous") {
      const finalized = await releaseOutboxClaimWithoutSend(
        supabase,
        row.id,
        row.claim_token,
        row.claim_expires_at,
        disposition.message
      );
      if (!finalized) interrupted += 1;
    } else {
      const finalized = await markOutboxFailed(
        supabase,
        row.id,
        row.claim_token,
        row.claim_expires_at,
        row.attempt_count ?? 0,
        disposition.message
      );
      if (!finalized) interrupted += 1;
    }
  }

  return {
    attempted: rows.length,
    accepted,
    interrupted: interrupted || undefined
  };
}

/**
 * Prompt delivery after enqueue: Worker waitUntil when available; otherwise background promise.
 * Rows stay queued for /api/cron/executive-assistant if this path is interrupted.
 */
export function scheduleExecutiveOutboxDrain(supabase: SupabaseClient): void {
  runInWorkerBackground(() => drainExecutiveOutbox(supabase));
}