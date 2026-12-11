import type { ExecutiveOutboxKind, ExecutiveOutboxStatus } from "@/lib/executive-assistant/types";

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

type OutboxRow = {
  id: string;
  attempt_count: number;
  claim_token: string | null;
  recipient_email: string;
  subject: string;
  html_body: string;
  text_body: string;
};

export async function claimExecutiveOutboxBatch(
  supabase: SupabaseClient,
  limit = 8,
  workerId = "digiwhiteboard"
): Promise<OutboxRow[]> {
  const { data, error } = await supabase.rpc("claim_executive_outbox_batch", {
    p_limit: limit,
    p_lease_seconds: LEASE_SECONDS,
    p_worker_id: workerId
  });
  if (error) {
    return legacyClaimFallback(supabase, limit);
  }
  return (data ?? []) as OutboxRow[];
}

async function legacyClaimFallback(supabase: SupabaseClient, limit: number): Promise<OutboxRow[]> {
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("executive_assistant_outbox")
    .select("*")
    .in("status", ["queued", "failed", "pending"])
    .lte("next_attempt_at", now)
    .order("created_at", { ascending: true })
    .limit(limit);
  return (data ?? []) as OutboxRow[];
}

export async function markOutboxProviderAccepted(
  supabase: SupabaseClient,
  id: string,
  providerMessageId?: string
) {
  const now = new Date().toISOString();
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: "provider_accepted" as ExecutiveOutboxStatus,
      provider_message_id: providerMessageId ?? null,
      provider_accepted_at: now,
      claim_token: null,
      claim_expires_at: null,
      updated_at: now
    })
    .eq("id", id);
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

export async function markOutboxFailed(supabase: SupabaseClient, id: string, attemptCount: number, message: string) {
  const dead = attemptCount + 1 >= MAX_ATTEMPTS;
  const nextAttempt = dead ? null : new Date(Date.now() + backoffMs(attemptCount)).toISOString();
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: dead ? "dead_letter" : "failed",
      attempt_count: attemptCount + 1,
      last_error: message.slice(0, 500),
      next_attempt_at: nextAttempt,
      claim_token: null,
      claim_expires_at: null,
      updated_at: new Date().toISOString()
    })
    .eq("id", id);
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