import type { getServiceSupabase } from "@/lib/supabase/server";
import {
  assertBudgetAllows,
  recordBudgetUse,
  type BreckenOrchestrationBudget
} from "@/lib/brecken/budgets";
import { formatAuthorizedRuffOpsContext, opsDogIdsForGingrAnimal } from "@/lib/brecken/authorized-context";
import { concernKeywords, textMatchesConcern } from "@/lib/brecken/context-relevance";
import { formatMemoryForPrompt, retrieveCanineMemory } from "@/lib/brecken/memory";

type Db = ReturnType<typeof getServiceSupabase>;

export type BreckenToolName =
  | "retrieve_canine_memory"
  | "retrieve_ruffops_context"
  | "list_prior_assessments"
  | "propose_escalation";

export type BreckenToolResult = {
  tool: BreckenToolName;
  ok: boolean;
  content: string;
  requiresHumanGate?: boolean;
};

/** Typed server-authorized tools only. Consequential actions stay human-gated. */
export async function runBreckenTool(
  db: Db,
  budget: BreckenOrchestrationBudget,
  tool: BreckenToolName,
  input: {
    userId: string;
    gingrAnimalId?: string | null;
    urgency?: string | null;
    concern?: string;
    focusAreas?: string[];
    canViewTrackIncidents?: boolean;
  }
): Promise<BreckenToolResult> {
  assertBudgetAllows(budget, "tool");
  recordBudgetUse(budget, "tool");

  if (tool === "retrieve_canine_memory") {
    const animalId = input.gingrAnimalId?.trim();
    if (!animalId) return { tool, ok: true, content: "No dog associated; memory skipped." };
    const concern = `${input.concern ?? ""} ${(input.focusAreas ?? []).join(" ")}`.trim();
    const keywords = concernKeywords(concern);
    const entries = await retrieveCanineMemory(db, animalId, 8);
    const relevant = keywords.length
      ? entries.filter((entry) =>
          entry.entryKind === "staff_note"
            ? textMatchesConcern(entry.content, keywords)
            : textMatchesConcern(entry.content, keywords)
        )
      : entries.filter((entry) => entry.entryKind === "staff_note").slice(0, 2);
    if (!relevant.length) {
      return {
        tool,
        ok: true,
        content:
          "No concern-relevant canine memory loaded (AI summaries are interpretations only; unrelated memory omitted)."
      };
    }
    return { tool, ok: true, content: formatMemoryForPrompt(relevant.slice(0, 4)) };
  }

  if (tool === "retrieve_ruffops_context") {
    const animalId = input.gingrAnimalId?.trim();
    if (!animalId) return { tool, ok: true, content: "No Gingr animal linked; RuffOps context skipped." };
    const concern = `${input.concern ?? ""} ${(input.focusAreas ?? []).join(" ")}`.trim();
    return {
      tool,
      ok: true,
      content: await formatAuthorizedRuffOpsContext(db, animalId, concern, {
        canViewTrackIncidents: Boolean(input.canViewTrackIncidents)
      })
    };
  }

  if (tool === "list_prior_assessments") {
    const animalId = input.gingrAnimalId?.trim();
    if (!animalId) return { tool, ok: true, content: "No dog associated; prior assessments skipped." };
    const opsDogIds = await opsDogIdsForGingrAnimal(db, animalId);
    if (!opsDogIds.length) {
      return { tool, ok: true, content: "No ops dog profile linked to this Gingr animal; prior assessments skipped." };
    }
    const { data, error } = await db
      .from("brecken_assessments")
      .select("id, created_at, urgency_level, summary, status, created_by_user_id")
      .in("dog_external_id", opsDogIds)
      .in("status", ["analyzed", "reviewed"])
      .order("created_at", { ascending: false })
      .limit(8);
    if (error) throw new Error(error.message || "Unable to list prior assessments.");
    if (!data?.length) return { tool, ok: true, content: "No prior saved assessments for this dog at this organization." };
    const header =
      "Unverified AI interpretation summaries (not staff reports or confirmed clinical findings):\n";
    return {
      tool,
      ok: true,
      content:
        header +
        data
          .map((row) => {
            const bySelf = row.created_by_user_id === input.userId ? "" : " (another staff member)";
            return `- ${row.created_at} [${row.urgency_level}/${row.status}]${bySelf} ${String(row.summary ?? "").slice(0, 180)}`;
          })
          .join("\n")
    };
  }

  // propose_escalation never auto-executes care actions.
  const urgent = input.urgency === "emergency" || input.urgency === "urgent";
  return {
    tool,
    ok: true,
    requiresHumanGate: true,
    content: urgent
      ? "Human gate: escalate to on-site lead / emergency veterinarian. Brecken does not create incidents automatically."
      : "Human gate: no automatic escalation. Staff may document follow-up through existing ops workflows."
  };
}
