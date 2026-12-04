import type { getServiceSupabase } from "@/lib/supabase/server";
import { BRECKEN_MAX_MEMORY_ENTRIES, BRECKEN_ORG_SCOPE } from "@/lib/brecken/budgets";

type Db = ReturnType<typeof getServiceSupabase>;

export type BreckenMemoryEntry = {
  id: string;
  gingrAnimalId: string;
  entryKind: string;
  content: string;
  provenance: Record<string, unknown>;
  assessmentId: string | null;
  createdAt: string;
};

export async function retrieveCanineMemory(db: Db, gingrAnimalId: string, limit = BRECKEN_MAX_MEMORY_ENTRIES) {
  const id = gingrAnimalId.trim();
  if (!id) return [] as BreckenMemoryEntry[];
  const { data, error } = await db
    .from("brecken_canine_memory")
    .select("id, gingr_animal_id, entry_kind, content, provenance, assessment_id, created_at")
    .eq("gingr_animal_id", id)
    .eq("org_scope", BRECKEN_ORG_SCOPE)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message || "Unable to load canine memory.");
  return (data ?? []).map((row) => ({
    id: String(row.id),
    gingrAnimalId: String(row.gingr_animal_id),
    entryKind: String(row.entry_kind),
    content: String(row.content ?? ""),
    provenance: (row.provenance && typeof row.provenance === "object" ? row.provenance : {}) as Record<string, unknown>,
    assessmentId: row.assessment_id ? String(row.assessment_id) : null,
    createdAt: String(row.created_at)
  }));
}

export async function appendCanineMemory(
  db: Db,
  input: {
    gingrAnimalId: string;
    entryKind: "observation_summary" | "assessment_ref" | "incremental_summary" | "staff_note";
    content: string;
    assessmentId?: string | null;
    createdByUserId: string;
    provenance?: Record<string, unknown>;
  }
) {
  const gingrAnimalId = input.gingrAnimalId.trim();
  const content = input.content.trim().slice(0, 4000);
  if (!gingrAnimalId || !content) return null;
  const { data, error } = await db
    .from("brecken_canine_memory")
    .insert({
      gingr_animal_id: gingrAnimalId,
      org_scope: BRECKEN_ORG_SCOPE,
      entry_kind: input.entryKind,
      content,
      assessment_id: input.assessmentId ?? null,
      created_by_user_id: input.createdByUserId,
      provenance: {
        source: "brecken_assessment",
        recorded_at: new Date().toISOString(),
        author_user_id: input.createdByUserId,
        ...(input.provenance ?? {})
      }
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message || "Unable to save canine memory.");
  return data?.id ? String(data.id) : null;
}

function memoryLabel(entryKind: string) {
  if (entryKind === "staff_note") return "staff-attributed note";
  return "AI interpretation (unverified)";
}

export function formatMemoryForPrompt(entries: BreckenMemoryEntry[]) {
  if (!entries.length) return "No prior canine memory entries for this animal.";
  return entries
    .slice()
    .reverse()
    .map((entry) => {
      const source =
        entry.provenance && typeof entry.provenance === "object" && "source" in entry.provenance
          ? String(entry.provenance.source ?? "")
          : "";
      const provenance = source ? ` provenance=${source}` : "";
      return `- (${entry.createdAt}) [${memoryLabel(entry.entryKind)} / ${entry.entryKind}]${provenance} ${entry.content}`;
    })
    .join("\n");
}
