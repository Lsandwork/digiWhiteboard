import type { ExecutiveOutboxKind, ExecutiveOutboxStatus } from "@/lib/executive-assistant/types";
import { ExecutiveOutboxClaimUnavailableError } from "@/lib/executive-assistant/outbox-claim";
import { canFinalizeWithActiveClaim } from "@/lib/executive-assistant/delivery-logic";
import { emitSystemHealthEvent } from "@/lib/system-health/events";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export type OutboxInsert = {
  idempotencyKey: string;
  recipientEmail: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  kind: ExecutiveOutboxKind;
  sourceEventType?: string | null;
  sourceId?: string | null;
  qaLabel?: string | null;
};

const MAX_ATTEMPTS = 8;
const LEASE_SECONDS = 120;

function backoffMs(attempt: number): number {
  return Math.min(3600_000, 30_000 * 2 ** attempt);
}

export async function enqueueExecutiveOutbox(
  supabase: SupabaseClient,
  input: OutboxInsert
): Promise<{ id: string; created: boolean }> {
  const existing = await supabase
    .from("executive_assistant_outbox")
    .select("id")
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existing.data?.id) {
    return { id: existing.data.id, created: false };
  }

  const { data, error } = await supabase
    .from("executive_assistant_outbox")
    .insert({
      idempotency_key: input.idempotencyKey,
      recipient_email: input.recipientEmail,
      subject: input.subject,
      html_body: input.htmlBody,
      text_body: input.textBody,
      kind: input.kind,
      source_event_type: input.sourceEventType ?? null,
      source_id: input.sourceId ?? null,
      qa_label: input.qaLabel ?? null,
      status: "queued",
      next_attempt_at: new Date().toISOString()
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      const retry = await supabase
        .from("executive_assistant_outbox")
        .select("id")
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (retry.data?.id) return { id: retry.data.id, created: false };
    }
    throw new Error(error.message || "Unable to enqueue executive outbox row.");
  }

  return { id: data.id, created: true };
}

export type ClaimedOutboxRow = {
  id: string;
  attempt_count: number;
  claim_token: string | null;
  claim_expires_at: string | null;
  idempotency_key: string;
  recipient_email: string;
  subject: string;
  html_body: string;
  text_body: string;
};

async function recordClaimUnavailable(errorMessage: string, cause?: unknown) {
  await emitSystemHealthEvent({
    eventType: "executive_outbox_claim_failed",
    eventCategory: "system",
    severity: "critical",
    module: "executive_assistant",
    integration: "supabase",
    status: "fail_closed",
    message: "Executive outbox claim RPC unavailable — no concurrent unclaimed sends.",
    metadata: {
      rpc: "claim_executive_outbox_batch",
      error: errorMessage.slice(0, 500),
      cause: cause instanceof Error ? cause.message : String(cause ?? "")
    }
  });
}

export async function claimExecutiveOutboxBatch(
  supabase: SupabaseClient,
  limit = 8,
  workerId = "digiwhiteboard"
): Promise<ClaimedOutboxRow[]> {
  const { data, error } = await supabase.rpc("claim_executive_outbox_batch", {
    p_limit: limit,
    p_lease_seconds: LEASE_SECONDS,
    p_worker_id: workerId
  });
  if (error) {
    const message = error.message || "claim_executive_outbox_batch failed";
    await recordClaimUnavailable(message, error);
    throw new ExecutiveOutboxClaimUnavailableError(message, error);
  }
  return (data ?? []) as ClaimedOutboxRow[];
}

async function finalizeWithClaim(
  supabase: SupabaseClient,
  id: string,
  claimToken: string | null | undefined,
  claimExpiresAt: string | null | undefined,
  patch: Record<string, unknown>
): Promise<boolean> {
  const nowMs = Date.now();
  if (
    !canFinalizeWithActiveClaim({
      rowClaimToken: claimToken,
      activeClaimToken: claimToken,
      claimExpiresAt,
      nowMs
    })
  ) {
    return false;
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("executive_assistant_outbox")
    .update({ ...patch, updated_at: now })
    .eq("id", id)
    .eq("claim_token", claimToken as string)
    .select("id")
    .maybeSingle();
  if (error || !data?.id) return false;
  return true;
}

export async function markOutboxProviderAccepted(
  supabase: SupabaseClient,
  id: string,
  claimToken: string | null | undefined,
  claimExpiresAt: string | null | undefined,
  providerMessageId?: string
): Promise<boolean> {
  const now = new Date().toISOString();
  return finalizeWithClaim(supabase, id, claimToken, claimExpiresAt, {
    status: "provider_accepted" as ExecutiveOutboxStatus,
    provider_message_id: providerMessageId ?? null,
    provider_accepted_at: now,
    claim_token: null,
    claim_expires_at: null
  });
}

export async function markOutboxDelivered(supabase: SupabaseClient, id: string) {
  const now = new Date().toISOString();
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: "delivered",
      delivered_at: now,
      updated_at: now
    })
    .eq("id", id);
}

export async function markOutboxFailed(
  supabase: SupabaseClient,
  id: string,
  claimToken: string | null | undefined,
  claimExpiresAt: string | null | undefined,
  attemptCount: number,
  message: string
): Promise<boolean> {
  const dead = attemptCount + 1 >= MAX_ATTEMPTS;
  const nextAttempt = dead ? null : new Date(Date.now() + backoffMs(attemptCount)).toISOString();
  return finalizeWithClaim(supabase, id, claimToken, claimExpiresAt, {
    status: dead ? "dead_letter" : "failed",
    attempt_count: attemptCount + 1,
    last_error: message.slice(0, 500),
    next_attempt_at: nextAttempt,
    claim_token: null,
    claim_expires_at: null
  });
}

/** Release processing state when the worker cannot verify provider outcome (interrupt / lost lease). */
export async function releaseOutboxClaimWithoutSend(
  supabase: SupabaseClient,
  id: string,
  claimToken: string | null | undefined,
  claimExpiresAt: string | null | undefined,
  reason: string
): Promise<boolean> {
  return finalizeWithClaim(supabase, id, claimToken, claimExpiresAt, {
    status: "queued",
    last_error: reason.slice(0, 500),
    claim_token: null,
    claim_expires_at: null
  });
}

export async function markOutboxBounced(supabase: SupabaseClient, providerMessageId: string, reason: string) {
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: "bounced",
      last_error: reason.slice(0, 500),
      updated_at: new Date().toISOString()
    })
    .eq("provider_message_id", providerMessageId);
}

export async function recordBriefingRun(
  supabase: SupabaseClient,
  input: {
    idempotencyKey: string;
    slot: string;
    pacificDate: string;
    catchUp: boolean;
    outboxId: string | null;
  }
): Promise<boolean> {
  const { error } = await supabase.from("executive_assistant_briefing_runs").insert({
    idempotency_key: input.idempotencyKey,
    slot: input.slot,
    pacific_date: input.pacificDate,
    catch_up: input.catchUp,
    outbox_id: input.outboxId
  });
  if (error?.code === "23505") return false;
  if (error) throw new Error(error.message);
  return true;
}

export async function hasBriefingRun(supabase: SupabaseClient, idempotencyKey: string): Promise<boolean> {
  const { data } = await supabase
    .from("executive_assistant_briefing_runs")
    .select("id")
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  return Boolean(data?.id);
}

export async function listExecutiveOutboxHistory(supabase: SupabaseClient, limit = 40) {
  const { data, error } = await supabase
    .from("executive_assistant_outbox")
    .select(
      "id, subject, kind, status, created_at, provider_accepted_at, delivered_at, last_error, attempt_count, idempotency_key"
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return data ?? [];
}

export { ExecutiveOutboxClaimUnavailableError } from "@/lib/executive-assistant/outbox-claim";