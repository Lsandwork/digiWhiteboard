import type { getServiceSupabase } from "@/lib/supabase/server";
import { concernKeywords, textMatchesConcern } from "@/lib/brecken/context-relevance";

type Db = ReturnType<typeof getServiceSupabase>;

const OPEN_INCIDENT_STATUSES = new Set(["new", "open", "in_progress", "pending", "assigned"]);

/** Resolve canonical Gingr animal id from an ops_dogs uuid when linked. */
export async function gingrAnimalIdForOpsDog(db: Db, opsDogId: string | null | undefined): Promise<string | null> {
  const id = opsDogId?.trim();
  if (!id) return null;
  const { data, error } = await db.from("ops_dogs").select("gingr_animal_id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message || "Unable to resolve the dog's Gingr id.");
  return data?.gingr_animal_id ? String(data.gingr_animal_id).trim() : null;
}

export async function opsDogIdsForGingrAnimal(db: Db, gingrAnimalId: string): Promise<string[]> {
  const id = gingrAnimalId.trim();
  if (!id) return [];
  const { data, error } = await db.from("ops_dogs").select("id").eq("gingr_animal_id", id).limit(8);
  if (error) throw new Error(error.message || "Unable to map Gingr animal to ops dogs.");
  return (data ?? []).map((row) => String(row.id));
}

/**
 * Server-authorized RuffOps + Gingr-linked history for prompts.
 * Returns plain text only; omits sections when data is unavailable.
 */
export async function formatAuthorizedRuffOpsContext(
  db: Db,
  gingrAnimalId: string,
  concern = "",
  options?: { canViewTrackIncidents?: boolean }
): Promise<string> {
  const animalId = gingrAnimalId.trim();
  if (!animalId) return "No linked Gingr animal; authorized ops history skipped.";

  const keywords = concernKeywords(concern);
  if (!keywords.length) {
    return "Authorized ops history not bulk-loaded: add a specific concern before retrieving body checks or incidents.";
  }

  const sections: string[] = [];

  try {
    const { data: bodyChecks, error } = await db
      .from("body_check_reports")
      .select("inspected_at, severity, follow_up_status, notes, staff_name")
      .eq("gingr_animal_id", animalId)
      .order("inspected_at", { ascending: false })
      .limit(3);
    if (!error && bodyChecks?.length) {
      const relevant = bodyChecks.filter((row) =>
        textMatchesConcern(`${row.severity} ${row.follow_up_status} ${row.notes ?? ""}`, keywords)
      );
      if (relevant.length) {
        sections.push(
          "Concern-relevant body checks (staff-submitted, Gingr animal scoped):\n" +
            relevant
              .map((row) => {
                const note = row.notes ? ` note="${String(row.notes).slice(0, 80)}"` : "";
                return `- ${row.inspected_at} severity=${row.severity} follow_up=${row.follow_up_status}${note}`;
              })
              .join("\n")
        );
      }
    }
  } catch {
    // body_check_reports may be absent in partial environments.
  }

  if (options?.canViewTrackIncidents) {
    try {
      const { data: incidents, error } = await db
      .from("track_incidents")
      .select("occurred_at, incident_type, status, priority, notes")
      .eq("gingr_animal_id", animalId)
      .order("occurred_at", { ascending: false })
      .limit(3);
      if (!error && incidents?.length) {
        const open = incidents.filter((row) => OPEN_INCIDENT_STATUSES.has(String(row.status ?? "").toLowerCase()));
        const rows = (open.length ? open : incidents).slice(0, 3);
        const relevant = rows.filter((row) =>
          textMatchesConcern(`${row.incident_type} ${row.status} ${row.priority} ${row.notes ?? ""}`, keywords)
        );
        if (relevant.length) {
          sections.push(
            "Concern-relevant track incidents (Gingr animal scoped):\n" +
              relevant
                .map((row) => {
                  const note = row.notes ? ` note="${String(row.notes).slice(0, 80)}"` : "";
                  return `- ${row.occurred_at ?? "unknown"} ${row.incident_type} status=${row.status}${note}`;
                })
                .join("\n")
          );
        }
      }
    } catch {
      // track_incidents optional.
    }
  }

  try {
    const opsIds = await opsDogIdsForGingrAnimal(db, animalId);
    if (opsIds.length) {
      const { data: assessments, error: assessmentError } = await db
        .from("brecken_assessments")
        .select("id")
        .in("dog_external_id", opsIds)
        .in("status", ["analyzed", "reviewed"])
        .order("created_at", { ascending: false })
        .limit(20);
      const assessmentIds = !assessmentError && assessments?.length ? assessments.map((row) => String(row.id)) : [];
      if (assessmentIds.length) {
        const { data: feedback, error } = await db
          .from("brecken_feedback_events")
          .select("feedback_kind, verified, notes, created_at")
          .eq("verified", true)
          .in("assessment_id", assessmentIds)
          .order("created_at", { ascending: false })
          .limit(3);
        if (!error && feedback?.length) {
          const relevant = feedback.filter((row) =>
            textMatchesConcern(`${row.feedback_kind} ${row.notes ?? ""}`, keywords)
          );
          if (relevant.length) {
            sections.push(
              "Verified staff feedback (same Gingr animal / org; not AI interpretation):\n" +
                relevant
                  .map((row) => `- ${row.created_at} ${row.feedback_kind}${row.notes ? `: ${String(row.notes).slice(0, 80)}` : ""}`)
                  .join("\n")
            );
          }
        }
      }
    }
  } catch {
    // feedback tables optional until migration 124.
  }

  if (!sections.length) {
    return "No concern-relevant authorized ops records for this Gingr animal (unrelated history was not loaded).";
  }
  return sections.join("\n\n");
}