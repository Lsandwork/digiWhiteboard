import { getServiceSupabase } from "@/lib/supabase/server";
import { createOpsNotification } from "@/lib/ops-command-center/notifications";
import { writeOpsAuditEvent } from "@/lib/ops-command-center/audit";
import type { OpsActor } from "@/lib/ops-command-center/types";

export async function createShiftHandoff(input: {
  fromShift: string;
  toShift: string;
  summary: string;
  fields: Record<string, string | null | undefined>;
  actor?: OpsActor;
}) {
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("ops_shift_handoffs")
    .insert({
      from_shift: input.fromShift,
      to_shift: input.toShift,
      submitted_by_admin_id: input.actor?.adminId ?? null,
      submitted_by_name: input.actor?.name || input.actor?.email || null,
      summary: input.summary,
      unresolved_incidents: input.fields.unresolvedIncidents ?? null,
      important_dogs: input.fields.importantDogs ?? null,
      medication: input.fields.medication ?? null,
      feeding: input.fields.feeding ?? null,
      behavior_concerns: input.fields.behaviorConcerns ?? null,
      late_pickups: input.fields.latePickups ?? null,
      transportation_issues: input.fields.transportationIssues ?? null,
      owner_follow_ups: input.fields.ownerFollowUps ?? null,
      grooming_pending: input.fields.groomingPending ?? null,
      training_pending: input.fields.trainingPending ?? null,
      open_tasks: input.fields.openTasks ?? null,
      system_issues: input.fields.systemIssues ?? null
    })
    .select("*")
    .single();
  if (error || !data) return null;
  await createOpsNotification({
    roleKey: input.toShift.includes("overnight") ? "overnight" : "team_leader",
    title: `Shift handoff ready: ${input.fromShift} → ${input.toShift}`,
    body: input.summary.slice(0, 180),
    priority: "high",
    hrefTab: "shift_handoff",
    dedupeKey: `handoff:${data.id}`
  });
  await writeOpsAuditEvent({
    actor: input.actor,
    action: "ops.shift_handoff.submitted",
    objectType: "ops_shift_handoff",
    objectId: String(data.id),
    sourceModule: "shift_handoff"
  });
  return data;
}

export async function acknowledgeShiftHandoff(input: { handoffId: string; actor?: OpsActor }) {
  const supabase = getServiceSupabase();
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("ops_shift_handoffs")
    .update({
      acknowledged_at: now,
      acknowledged_by_admin_id: input.actor?.adminId ?? null,
      acknowledged_by_name: input.actor?.name || input.actor?.email || null,
      updated_at: now
    })
    .eq("id", input.handoffId)
    .select("*")
    .maybeSingle();
  return data;
}

export async function listRecentShiftHandoffs(limit = 10) {
  const supabase = getServiceSupabase();
  const { data } = await supabase
    .from("ops_shift_handoffs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}
