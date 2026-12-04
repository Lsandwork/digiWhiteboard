import type { AdminSession } from "@/lib/admin/session";
import type { getServiceSupabase } from "@/lib/supabase/server";
import { opsDogIdsForGingrAnimal } from "@/lib/brecken/authorized-context";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { resolveBreckenDog } from "@/lib/brecken/dogs";
import type {
  BreckenBodyCheckView,
  BreckenDogIntelligenceProfile,
  BreckenFeedbackHistoryView,
  BreckenIncidentView,
  BreckenMemorySummaryView,
  BreckenPriorAssessmentView
} from "@/lib/brecken/intelligence-contract";
import { retrieveCanineMemory } from "@/lib/brecken/memory";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { canViewTrackIncidents } from "@/lib/brecken/track-incidents-access";

type Db = ReturnType<typeof getServiceSupabase>;

function findingLabels(groups: unknown) {
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((item) => {
    if (!item || typeof item !== "object" || !("label" in item)) return [];
    const label = String((item as { label?: unknown }).label ?? "").trim();
    return label ? [label] : [];
  });
}

function mapBodyCheck(row: Record<string, unknown>): BreckenBodyCheckView {
  return {
    id: String(row.id),
    inspectedAt: String(row.inspected_at ?? ""),
    severity: String(row.severity ?? "unspecified"),
    followUpStatus: String(row.follow_up_status ?? "unspecified"),
    notes: row.notes ? String(row.notes).slice(0, 500) : null,
    findings: [
      ...findingLabels(row.ears),
      ...findingLabels(row.nails),
      ...findingLabels(row.body_grooming),
      ...findingLabels(row.body_physical)
    ]
  };
}

export async function buildBreckenDogIntelligenceProfile(
  db: Db,
  session: AdminSession,
  opsDogId: string
): Promise<BreckenDogIntelligenceProfile> {
  const id = breckenUuid(opsDogId, "dog");
  if (!id) throw new BreckenRequestError("Invalid dog id.", 400);
  const dog = await resolveBreckenDog(db, session, id);
  if (!dog) throw new BreckenRequestError("Dog not found.", 404);
  const userId = await resolveBreckenStaffId(db, session);
  const gingrAnimalId = dog.gingrAnimalId?.trim() || null;
  const gingrLinked = Boolean(gingrAnimalId);
  const trackIncidentsAuthorized = gingrLinked ? await canViewTrackIncidents(db, session) : false;

  let memorySummaries: BreckenMemorySummaryView[] = [];
  let priorAssessments: BreckenPriorAssessmentView[] = [];
  let bodyChecks: BreckenBodyCheckView[] = [];
  let incidents: BreckenIncidentView[] = [];
  let feedbackHistory: BreckenFeedbackHistoryView[] = [];

  if (gingrAnimalId) {
    try {
      const memory = await retrieveCanineMemory(db, gingrAnimalId, 6);
      memorySummaries = memory.map((entry) => ({
        id: entry.id,
        entryKind: entry.entryKind,
        recordKind: entry.entryKind === "staff_note" ? ("staff_attributed" as const) : ("ai_interpretation" as const),
        content: entry.content.slice(0, 400),
        createdAt: entry.createdAt,
        provenanceSource:
          entry.provenance && typeof entry.provenance === "object" && "source" in entry.provenance
            ? String(entry.provenance.source ?? "").slice(0, 80) || null
            : null
      }));
    } catch {
      memorySummaries = [];
    }

    const opsIds = await opsDogIdsForGingrAnimal(db, gingrAnimalId);
    if (opsIds.length) {
      const { data: assessments } = await db
        .from("brecken_assessments")
        .select("id, created_at, urgency_level, summary, status, created_by_user_id")
        .in("dog_external_id", opsIds)
        .in("status", ["analyzed", "reviewed"])
        .order("created_at", { ascending: false })
        .limit(8);
      priorAssessments = (assessments ?? []).map((row) => ({
        id: String(row.id),
        createdAt: String(row.created_at),
        urgency: String(row.urgency_level ?? "unable_to_assess"),
        status: String(row.status),
        summary: String(row.summary ?? "").slice(0, 180),
        createdByCurrentUser: String(row.created_by_user_id) === userId,
        recordKind: "ai_interpretation_unverified" as const
      }));

      const assessmentIds = priorAssessments.map((item) => item.id);
      if (assessmentIds.length) {
        const { data: feedback } = await db
          .from("brecken_feedback_events")
          .select("id, assessment_id, feedback_kind, notes, verified, created_at, user_id, verified_by_user_id")
          .eq("verified", true)
          .in("assessment_id", assessmentIds)
          .order("created_at", { ascending: false })
          .limit(12);
        feedbackHistory = (feedback ?? []).map((row) => ({
          id: String(row.id),
          assessmentId: String(row.assessment_id),
          kind: String(row.feedback_kind),
          notes: String(row.notes ?? "").slice(0, 300),
          verified: true as const,
          recordKind: "verified_staff_feedback" as const,
          createdAt: String(row.created_at),
          authorIsCurrentUser: row.user_id ? String(row.user_id) === userId : false,
          verifierIsCurrentUser: row.verified_by_user_id ? String(row.verified_by_user_id) === userId : false
        }));
      }
    }

    try {
      const { data: checks } = await db
        .from("body_check_reports")
        .select("id, inspected_at, severity, follow_up_status, notes, ears, nails, body_grooming, body_physical")
        .eq("gingr_animal_id", gingrAnimalId)
        .order("inspected_at", { ascending: false })
        .limit(8);
      bodyChecks = (checks ?? []).map((row) => mapBodyCheck(row as Record<string, unknown>));
    } catch {
      bodyChecks = [];
    }

    if (trackIncidentsAuthorized) {
      try {
        const { data: rows } = await db
          .from("track_incidents")
          .select("id, occurred_at, incident_type, status, priority, notes")
          .eq("gingr_animal_id", gingrAnimalId)
          .order("occurred_at", { ascending: false })
          .limit(6);
        incidents = (rows ?? []).map((row) => ({
          id: String(row.id),
          occurredAt: row.occurred_at ? String(row.occurred_at) : null,
          incidentType: String(row.incident_type ?? "Incident"),
          status: String(row.status ?? "unknown"),
          priority: String(row.priority ?? "medium"),
          notesExcerpt: row.notes ? String(row.notes).slice(0, 120) : null
        }));
      } catch {
        incidents = [];
      }
    }
  }

  return {
    opsDogId: dog.id,
    dogName: dog.name,
    gingrAnimalId,
    capabilities: {
      audioAnalysis: false,
      activityFeed: false,
      trainingHistory: false,
      usageCostMetrics: false,
      gingrLinkedIdentity: gingrLinked,
      trackIncidentsAuthorized
    },
    memorySummaries,
    priorAssessments,
    bodyChecks,
    incidents,
    feedbackHistory
  };
}