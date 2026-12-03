import type { getServiceSupabase } from "@/lib/supabase/server";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";

type Db = ReturnType<typeof getServiceSupabase>;

export const BRECKEN_FEEDBACK_KINDS = [
  "helpful",
  "inaccurate",
  "missed_emergency",
  "clinical_concern",
  "other"
] as const;

export type BreckenFeedbackKind = (typeof BRECKEN_FEEDBACK_KINDS)[number];

export async function recordBreckenFeedback(
  db: Db,
  input: {
    assessmentId: string;
    userId: string;
    kind: string;
    notes?: string;
  }
) {
  if (!BRECKEN_FEEDBACK_KINDS.includes(input.kind as BreckenFeedbackKind)) {
    throw new BreckenRequestError("Unsupported feedback kind.", 400);
  }
  const { data: owned, error: ownedError } = await db
    .from("brecken_assessments")
    .select("id")
    .eq("id", input.assessmentId)
    .eq("created_by_user_id", input.userId)
    .maybeSingle();
  if (ownedError) throw new Error(ownedError.message || "Unable to verify assessment ownership.");
  if (!owned) throw new BreckenRequestError("Assessment not found.", 404);

  const { data, error } = await db
    .from("brecken_feedback_events")
    .insert({
      assessment_id: input.assessmentId,
      user_id: input.userId,
      feedback_kind: input.kind,
      notes: input.notes?.trim().slice(0, 2000) || null,
      verified: false
    })
    .select("id, feedback_kind, verified, created_at")
    .single();
  if (error) throw new Error(error.message || "Unable to record feedback.");
  return data;
}

/** Verified feedback requires a second staff action — never auto-verified from the model. */
export async function verifyBreckenFeedback(
  db: Db,
  input: { feedbackId: string; verifierUserId: string }
) {
  const { data: existing, error: loadError } = await db
    .from("brecken_feedback_events")
    .select("id, user_id, verified")
    .eq("id", input.feedbackId)
    .maybeSingle();
  if (loadError) throw new Error(loadError.message || "Unable to load feedback.");
  if (!existing) throw new BreckenRequestError("Feedback not found.", 404);
  if (existing.verified) throw new BreckenRequestError("Feedback already verified.", 409);
  if (existing.user_id && String(existing.user_id) === input.verifierUserId) {
    throw new BreckenRequestError("A second staff member must verify this feedback.", 403);
  }

  const { data, error } = await db
    .from("brecken_feedback_events")
    .update({
      verified: true,
      verified_by_user_id: input.verifierUserId,
      verified_at: new Date().toISOString()
    })
    .eq("id", input.feedbackId)
    .eq("verified", false)
    .select("id, verified, verified_at, verified_by_user_id")
    .maybeSingle();
  if (error) throw new Error(error.message || "Unable to verify feedback.");
  if (!data) throw new BreckenRequestError("Feedback not found or already verified.", 404);
  return data;
}
