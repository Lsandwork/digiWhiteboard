import type { getServiceSupabase } from "@/lib/supabase/server";

type Db = ReturnType<typeof getServiceSupabase>;

/** Only human-approved knowledge enters prompts. Proposed Grok content stays proposed. */
export async function listApprovedKnowledge(db: Db, limit = 20) {
  const { data, error } = await db
    .from("brecken_knowledge_versions")
    .select("id, slug, version, title, body, status, proposed_by, created_at")
    .eq("status", "approved")
    .order("slug", { ascending: true })
    .order("version", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message || "Unable to load approved knowledge.");
  return data ?? [];
}

export async function proposeKnowledge(
  db: Db,
  input: {
    slug: string;
    title: string;
    body: string;
    proposedBy: "staff" | "brecken_grok" | "system";
    evidence?: unknown[];
  }
) {
  const slug = input.slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 80);
  const title = input.title.trim().slice(0, 200);
  const body = input.body.trim().slice(0, 20000);
  if (!slug || !title || !body) throw new Error("Knowledge proposal requires slug, title, and body.");

  const { data: existing } = await db
    .from("brecken_knowledge_versions")
    .select("version")
    .eq("slug", slug)
    .order("version", { ascending: false })
    .limit(1);
  const version = Number(existing?.[0]?.version ?? 0) + 1;

  const { data, error } = await db
    .from("brecken_knowledge_versions")
    .insert({
      slug,
      version,
      title,
      body,
      status: "proposed",
      proposed_by: input.proposedBy,
      evidence: input.evidence ?? []
    })
    .select("id, slug, version, status")
    .single();
  if (error) throw new Error(error.message || "Unable to store knowledge proposal.");
  return data;
}

export function formatApprovedKnowledgeForPrompt(rows: Array<{ title?: string | null; body?: string | null; slug?: string | null; version?: number | null }>) {
  if (!rows.length) return "No approved knowledge versions loaded.";
  return rows
    .map((row) => `### ${row.title} (${row.slug}@v${row.version})\n${String(row.body ?? "").slice(0, 1500)}`)
    .join("\n\n");
}
