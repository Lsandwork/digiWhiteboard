import { computeCheckoutDisplayUntilIso, getCheckoutDisplayMinutes, getCheckoutDisplayMs } from "@/lib/checkout-display";
import { normalizeDog, type GingrWebhookPayload } from "@/lib/gingr";
import { sanitizeLiveTransitionRawPayload } from "@/lib/live-transition-public";
import { UNSIGNED_NOISE_WEBHOOK_TYPES } from "@/lib/gingr-webhook-recovery";
import { syncBoardDogToOpsCommandCenter } from "@/lib/ops-command-center/adapters/board";
import { reapStaleFitdogSyncRuns } from "@/lib/fitdog-ops/store";
import { getServiceSupabase } from "@/lib/supabase/server";

type SupabaseClient = ReturnType<typeof getServiceSupabase>;

const NOISE_TYPES = [...UNSIGNED_NOISE_WEBHOOK_TYPES];

/**
 * Mark unsigned reservation/noise events processed. Does not write the board,
 * send alerts, or read entity payloads into logs.
 */
export async function acknowledgeUnprocessedNoiseWebhooks(supabase: SupabaseClient, limit = 100) {
  const { data, error } = await supabase
    .from("gingr_webhook_events")
    .select("id")
    .in("webhook_type", NOISE_TYPES)
    .eq("processed", false)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  const ids = (data ?? []).map((row) => String((row as { id: string }).id));
  if (!ids.length) return { acknowledged: 0 };
  const updated = await supabase
    .from("gingr_webhook_events")
    .update({ processed: true, processing_error: null })
    .in("id", ids)
    .eq("processed", false)
    .select("id");
  if (updated.error) throw updated.error;
  return { acknowledged: updated.data?.length ?? 0 };
}

export type CheckoutReapplyDecision =
  | { action: "skip"; reason: "unverified" | "expired" | "incomplete" }
  | { action: "preserve"; hidden: true; displayUntil: string | null }
  | { action: "apply"; statusStartedAt: string; displayUntil: string };

type CheckoutRowState = { hidden: boolean; display_status: string; display_until: string | null };

/**
 * The display window starts at the event's created_at, never at "now".
 * An unverified event is not applied. A hidden or removed row is not unhidden
 * and its display_until is left unchanged. An expired window is not rewritten.
 */
export function decideCheckoutReapply(input: {
  verified: boolean | null | undefined;
  createdAt: string;
  now: Date;
  existing: CheckoutRowState | null;
}): CheckoutReapplyDecision {
  if (input.verified !== true) return { action: "skip", reason: "unverified" };
  const started = new Date(input.createdAt).getTime();
  if (!Number.isFinite(started)) return { action: "skip", reason: "incomplete" };
  if (input.now.getTime() >= started + getCheckoutDisplayMs()) return { action: "skip", reason: "expired" };
  if (input.existing && (input.existing.hidden || input.existing.display_status === "removed")) {
    return { action: "preserve", hidden: true, displayUntil: input.existing.display_until };
  }
  return {
    action: "apply",
    statusStartedAt: input.createdAt,
    displayUntil: computeCheckoutDisplayUntilIso(input.createdAt)
  };
}

/** Non-display fields only. Must not clear a manual hide or move display_until. */
export function checkoutPreservePatch(dog: {
  animal_name: string;
  owner_name: string | null;
  photo_url: string | null;
  room: string | null;
  gingr_animal_id: string | null;
}, nowIso: string) {
  return {
    animal_name: dog.animal_name,
    owner_name: dog.owner_name,
    photo_url: dog.photo_url,
    room: dog.room,
    gingr_animal_id: dog.gingr_animal_id,
    last_seen_from_gingr_at: nowIso,
    updated_at: nowIso
  };
}

/**
 * Re-apply checking_out rows that failed inside the current display window.
 * Older failures are left alone so departed dogs are not put back on the board.
 * No Shelly alert, no SMS, no email.
 */
export async function reapplyRecentFailedCheckouts(supabase: SupabaseClient, now = new Date(), limit = 20) {
  const since = new Date(now.getTime() - (getCheckoutDisplayMinutes() + 2) * 60_000).toISOString();
  const { data, error } = await supabase
    .from("gingr_webhook_events")
    .select("id, entity_id, payload, created_at, verified")
    .eq("webhook_type", "checking_out")
    .eq("processed", false)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;

  let applied = 0;
  let superseded = 0;
  let skipped = 0;
  for (const row of data ?? []) {
    const event = row as {
      id: string;
      entity_id: string | null;
      payload: GingrWebhookPayload;
      created_at: string;
      verified: boolean | null;
    };
    const outcome = await reapplyOneCheckout(supabase, event, now);
    if (outcome === "applied") applied += 1;
    else if (outcome === "superseded") superseded += 1;
    else skipped += 1;
  }
  return { applied, superseded, skipped };
}

async function reapplyOneCheckout(
  supabase: SupabaseClient,
  event: { id: string; entity_id: string | null; payload: GingrWebhookPayload; created_at: string; verified: boolean | null },
  now: Date
) {
  const early = decideCheckoutReapply({
    verified: event.verified,
    createdAt: event.created_at,
    now,
    existing: null
  });
  if (early.action === "skip") return "skipped" as const;

  const dog = normalizeDog(event.payload || {});
  if (event.entity_id) {
    const newer = await supabase
      .from("gingr_webhook_events")
      .select("id")
      .eq("entity_id", event.entity_id)
      .in("webhook_type", ["checking_out", "check_out", "checked_out"])
      .eq("processed", true)
      .eq("verified", true)
      .gt("created_at", event.created_at)
      .limit(1);
    if (newer.data?.length) {
      await supabase.from("gingr_webhook_events").update({ processed: true, processing_error: null }).eq("id", event.id).eq("processed", false);
      return "superseded" as const;
    }
  }

  if (!dog.gingr_reservation_id || !dog.animal_name) return "skipped" as const;

  const existing = await supabase
    .from("live_transition_dogs")
    .select("id, hidden, display_status, display_until, gingr_reservation_id")
    .eq("gingr_reservation_id", dog.gingr_reservation_id)
    .maybeSingle();
  if (existing.error) return "skipped" as const;
  const current = (existing.data as CheckoutRowState | null) ?? null;
  const decision = decideCheckoutReapply({
    verified: event.verified,
    createdAt: event.created_at,
    now,
    existing: current
  });
  if (decision.action === "skip") return "skipped" as const;

  const nowIso = now.toISOString();
  if (decision.action === "preserve") {
    if (!existing.data) return "skipped" as const;
    const preserved = await supabase
      .from("live_transition_dogs")
      .update(checkoutPreservePatch(dog, nowIso))
      .eq("id", (existing.data as { id: string }).id)
      .or("hidden.eq.true,display_status.eq.removed")
      .select("id, hidden, display_until")
      .maybeSingle();
    if (preserved.error || !preserved.data) return "skipped" as const;
    return "skipped" as const;
  }

  const row = {
    ...dog,
    current_status: "checking_out",
    display_status: "checking_out",
    hidden: false,
    status_started_at: decision.statusStartedAt,
    completed_at: null,
    display_until: decision.displayUntil,
    last_seen_from_gingr_at: nowIso,
    raw_payload: sanitizeLiveTransitionRawPayload({ ...(event.payload || {}), source: "gingr_webhook" }) ?? {},
    updated_at: nowIso
  };

  const saved = existing.data
    ? await supabase
        .from("live_transition_dogs")
        .update(row)
        .eq("id", (existing.data as { id: string }).id)
        .eq("hidden", false)
        .neq("display_status", "removed")
        .select("id")
        .maybeSingle()
    : await supabase.from("live_transition_dogs").insert(row).select("id").maybeSingle();
  if (saved.error || !saved.data) return "skipped" as const;

  await syncBoardDogToOpsCommandCenter({
    gingrAnimalId: dog.gingr_animal_id,
    gingrReservationId: dog.gingr_reservation_id,
    animalName: dog.animal_name,
    ownerName: dog.owner_name,
    photoUrl: dog.photo_url,
    room: dog.room,
    displayStatus: "checking_out",
    currentStatus: "checking_out",
    boardDogId: String((saved.data as { id: string }).id),
    occurredAt: decision.statusStartedAt
  });

  await supabase.from("gingr_webhook_events").update({ processed: true, processing_error: null }).eq("id", event.id).eq("processed", false);
  return "applied" as const;
}

export async function runWebhookMaintenance(supabase: SupabaseClient = getServiceSupabase({ timeoutMs: 8_000 })) {
  const [noise, checkouts, reaped] = await Promise.all([
    acknowledgeUnprocessedNoiseWebhooks(supabase),
    reapplyRecentFailedCheckouts(supabase),
    reapStaleFitdogSyncRuns(supabase)
  ]);
  return { noise, checkouts, reaped };
}
