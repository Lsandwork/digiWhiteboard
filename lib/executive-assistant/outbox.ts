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

const MAX_ATTEMPTS = 5;

function backoffMs(attempt: number): number {
  const base = Math.min(3600_000, 30_000 * 2 ** attempt);
  return base;
}

export async function enqueueExecutiveOutbox(
  supabase: SupabaseClient,
  input: OutboxInsert
): Promise<{ id: string; created: boolean }> {
  const existing = await supabase
    .from("executive_assistant_outbox")
    .select("id, status")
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
      status: "pending",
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

export async function claimPendingOutboxRows(supabase: SupabaseClient, limit = 8) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("executive_assistant_outbox")
    .select("*")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", now)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function markOutboxSending(supabase: SupabaseClient, id: string) {
  await supabase
    .from("executive_assistant_outbox")
    .update({ status: "sending" as ExecutiveOutboxStatus, updated_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["pending", "failed"]);
}

export async function markOutboxSent(supabase: SupabaseClient, id: string, providerMessageId?: string) {
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      provider_message_id: providerMessageId ?? null,
      updated_at: new Date().toISOString()
    })
    .eq("id", id);
}

export async function markOutboxFailed(supabase: SupabaseClient, id: string, attemptCount: number, message: string) {
  const nextAttempt =
    attemptCount + 1 >= MAX_ATTEMPTS
      ? null
      : new Date(Date.now() + backoffMs(attemptCount)).toISOString();
  await supabase
    .from("executive_assistant_outbox")
    .update({
      status: attemptCount + 1 >= MAX_ATTEMPTS ? "failed" : "pending",
      attempt_count: attemptCount + 1,
      last_error: message.slice(0, 500),
      next_attempt_at: nextAttempt,
      updated_at: new Date().toISOString()
    })
    .eq("id", id);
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