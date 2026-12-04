import type { getServiceSupabase } from "@/lib/supabase/server";
import { opsDogIdsForGingrAnimal } from "@/lib/brecken/authorized-context";
import { concernKeywords, textMatchesConcern } from "@/lib/brecken/context-relevance";

type Db = ReturnType<typeof getServiceSupabase>;

/**
 * Recurring hints only from documented attributed history (verified feedback or staff notes).
 * AI observation_summary memory never counts as confirmed recurrence.
 */
export async function detectAttributedRecurringConcern(
  db: Db,
  gingrAnimalId: string,
  concern: string
): Promise<boolean> {
  const keywords = concernKeywords(concern);
  if (!keywords.length) return false;

  const opsIds = await opsDogIdsForGingrAnimal(db, gingrAnimalId);
  if (opsIds.length) {
    const { data: assessments } = await db
      .from("brecken_assessments")
      .select("id")
      .in("dog_external_id", opsIds)
      .in("status", ["analyzed", "reviewed"])
      .limit(30);
    const assessmentIds = (assessments ?? []).map((row) => String(row.id));
    if (assessmentIds.length) {
      const { data: verified } = await db
        .from("brecken_feedback_events")
        .select("notes, feedback_kind")
        .eq("verified", true)
        .in("assessment_id", assessmentIds)
        .limit(12);
      for (const row of verified ?? []) {
        const text = `${row.feedback_kind} ${row.notes ?? ""}`;
        if (textMatchesConcern(text, keywords)) return true;
      }
    }
  }

  const { data: staffNotes } = await db
    .from("brecken_canine_memory")
    .select("content")
    .eq("gingr_animal_id", gingrAnimalId)
    .eq("entry_kind", "staff_note")
    .order("created_at", { ascending: false })
    .limit(8);
  for (const row of staffNotes ?? []) {
    if (textMatchesConcern(String(row.content ?? ""), keywords)) return true;
  }
  return false;
}