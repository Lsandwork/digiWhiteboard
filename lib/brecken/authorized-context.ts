import type { getServiceSupabase } from "@/lib/supabase/server";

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
export async function formatAuthorizedRuffOpsContext(db: Db, gingrAnimalId: string): Promise<string> {
  const animalId = gingrAnimalId.trim();
  if (!animalId) return "No linked Gingr animal; authorized ops history skipped.";

  const sections: string[] = [];

  try {
    const { data: bodyChecks, error } = await db
      .from("body_check_reports")
      .select("inspected_at, severity, follow_up_status, notes, staff_name")
      .eq("gingr_animal_id", animalId)
      .order("inspected_at", { ascending: false })
      .limit(3);
    if (!error && bodyChecks?.length) {
      sections.push(
        "Recent body checks (staff-submitted, same Gingr animal):\n" +
          bodyChecks
            .map((row) => {
              const note = row.notes ? ` notes="${String(row.notes).slice(0, 120)}"` : "";
              return `- ${row.inspected_at} severity=${row.severity} follow_up=${row.follow_up_status} by ${row.staff_name}${note}`;
            })
            .join("\n")
      );
    }
  } catch {
    // body_check_reports may be absent in partial environments.
  }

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
      sections.push(
        "Track incidents (Gingr-linked, same animal):\n" +
          rows
            .map((row) => {
              const note = row.notes ? ` notes="${String(row.notes).slice(0, 120)}"` : "";
              return `- ${row.occurred_at ?? "unknown"} ${row.incident_type} status=${row.status} priority=${row.priority}${note}`;
            })
            .join("\n")
      );
    }
  } catch {
    // track_incidents optional.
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
          sections.push(
            "Verified Brecken feedback (org staff, same dog):\n" +
              feedback
                .map((row) => `- ${row.created_at} ${row.feedback_kind}${row.notes ? `: ${String(row.notes).slice(0, 100)}` : ""}`)
                .join("\n")
          );
        }
      }
    }
  } catch {
    // feedback tables optional until migration 124.
  }

  if (!sections.length) return "No authorized body-check, incident, or verified-feedback history for this Gingr animal.";
  return sections.join("\n\n");
}