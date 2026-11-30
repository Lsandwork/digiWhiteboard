import { createHash } from "node:crypto";
import type { AdminSession } from "@/lib/admin/session";
import { analyzeFitdogImage, analyzeFitdogVideo, generateFitdogText, isGeminiConfigured } from "@/lib/ai/geminiClient";
import { parseGeminiJson } from "@/lib/ai/fitdogAiGuards";
import { getServiceSupabase } from "@/lib/supabase/server";
import { emergencyUrgency, normalizeBreckenResult, safeFallback } from "@/lib/brecken/safety";
import { removePrivateBreckenMedia, signedBreckenMediaUrl, uploadPrivateBreckenMedia, validateBreckenMedia } from "@/lib/brecken/storage";
import type { BreckenAnalysisMode, BreckenAssessmentSummary, BreckenConversationMessage, BreckenResult } from "@/lib/brecken/types";

const PROMPT_VERSION = "brecken-v2";
const SYSTEM = `You are Brecken, a careful canine-care observational assistant. Return JSON only: summary, observations, limitations, actions, urgency (emergency|urgent|needs_attention|monitor|unable_to_assess), followUp. You are not a veterinarian. State only observations grounded in supplied media; distinguish reported context from visible observations. Never diagnose, prescribe medication, fabricate measurements, anatomical overlays, timestamps, certainty percentages, or say that absence of visible signs proves health. Recommend urgent veterinary assessment when appropriate.`;
type Db = ReturnType<typeof getServiceSupabase>;

function actorId(session: AdminSession) {
  const id = session.adminUserId?.trim();
  if (!id) throw new Error("Your active staff account is not linked to a RuffOps user record.");
  return id;
}
function fingerprint(actor: string, concern: string, file: File | null) {
  return createHash("sha256").update(`${actor}:${concern}:${file?.name ?? ""}:${file?.size ?? 0}:${file?.lastModified ?? 0}`).digest("hex");
}
function modeFor(file: File | null): BreckenAnalysisMode {
  if (!file) return "text";
  return file.type.startsWith("video/") ? "video" : "image";
}
function dbError(error: { message?: string } | null, fallback: string) {
  if (error) throw new Error(error.message || fallback);
}
function stringList(value: unknown) { return Array.isArray(value) ? value.map(String).filter(Boolean) : []; }

async function ownedAssessment(db: Db, id: string, userId: string) {
  const { data, error } = await db.from("brecken_assessments").select("*").eq("id", id).eq("created_by_user_id", userId).maybeSingle();
  dbError(error, "Unable to load assessment.");
  return data as Record<string, unknown> | null;
}

function mapAssessment(
  row: Record<string, unknown>,
  media: Array<Record<string, unknown>>,
  urls: Array<string | null>,
  findings: Array<Record<string, unknown>> = [],
  messages: Array<Record<string, unknown>> = []
): BreckenAssessmentSummary {
  const result: BreckenResult = {
    summary: String(row.summary ?? "").trim(),
    observations: findings.filter((item) => item.kind === "observation").map((item) => String(item.content ?? "").trim()).filter(Boolean),
    limitations: stringList(row.limitations), actions: stringList(row.actions),
    urgency: String(row.urgency_level ?? "unable_to_assess") as BreckenResult["urgency"], followUp: "Continue the conversation with any additional context."
  };
  return {
    ...result, id: String(row.id), concern: String(row.concern ?? ""), dogExternalId: row.dog_external_id ? String(row.dog_external_id) : null,
    dogName: row.dog_name_snapshot ? String(row.dog_name_snapshot) : null, analysisMode: String(row.analysis_mode) as BreckenAnalysisMode,
    status: String(row.status) as BreckenAssessmentSummary["status"], createdAt: String(row.created_at),
    media: media.map((item, index) => ({ id: String(item.id), mimeType: String(item.mime_type), originalFilename: item.original_filename ? String(item.original_filename) : null, signedUrl: urls[index] ?? null })),
    messages: messages.map((item): BreckenConversationMessage => ({
      id: String(item.id),
      authorType: String(item.author_type) as BreckenConversationMessage["authorType"],
      content: String(item.content ?? ""),
      createdAt: String(item.created_at)
    }))
  };
}

export async function createBreckenAssessment(input: { session: AdminSession; concern: string; file: File | null; dogExternalId?: string | null; dogName?: string | null }) {
  const userId = actorId(input.session);
  const concern = input.concern.trim().slice(0, 2000);
  if (!concern && !input.file) throw new Error("Add a concern or choose media first.");
  const db = getServiceSupabase();
  const requestFingerprint = fingerprint(userId, concern, input.file);
  const existing = await db.from("brecken_assessments").select("id").eq("created_by_user_id", userId).eq("request_fingerprint", requestFingerprint).maybeSingle();
  dbError(existing.error, "Unable to check duplicate submission.");
  if (existing.data?.id) return getBreckenAssessment(String(existing.data.id), input.session);

  const analysisMode = modeFor(input.file);
  const urgency = emergencyUrgency(concern);
  const { data: created, error: createError } = await db.from("brecken_assessments").insert({
    created_by_user_id: userId, concern, dog_external_id: input.dogExternalId?.trim() || null, dog_name_snapshot: input.dogName?.trim().slice(0, 160) || null,
    analysis_mode: analysisMode, urgency_level: urgency ?? "unable_to_assess", status: "draft", prompt_version: PROMPT_VERSION, request_fingerprint: requestFingerprint
  }).select("*").single();
  dbError(createError, "Unable to create assessment.");
  const assessment = created as Record<string, unknown>;
  let storagePath: string | null = null;
  let mediaRow: Record<string, unknown> | null = null;
  try {
    let media: { buffer: Buffer; mimeType: string } | null = null;
    if (input.file) {
      media = await validateBreckenMedia(input.file);
      storagePath = await uploadPrivateBreckenMedia(String(assessment.id), input.file, media.buffer, media.mimeType);
      const inserted = await db.from("brecken_assessment_media").insert({ assessment_id: assessment.id, storage_path: storagePath, mime_type: media.mimeType, byte_size: input.file.size, original_filename: input.file.name.slice(0, 180) }).select("*").single();
      dbError(inserted.error, "Unable to record assessment media.");
      mediaRow = inserted.data as Record<string, unknown>;
    }

    const fallback = safeFallback(urgency ?? "unable_to_assess");
    let result = fallback;
    let model: string | null = null;
    if (!urgency && isGeminiConfigured()) {
      const prompt = `Reported concern: ${concern || "No written concern supplied."}\nMedia: ${media ? `A ${media.mimeType} file is supplied; inspect the actual bytes.` : "No media was supplied."}`;
      const generated = media?.mimeType.startsWith("video/")
        ? await analyzeFitdogVideo({ buffer: media.buffer, mimeType: media.mimeType, displayName: input.file!.name.slice(0, 120), systemInstruction: SYSTEM, userPrompt: prompt })
        : media
          ? await analyzeFitdogImage({ buffer: media.buffer, mimeType: media.mimeType, systemInstruction: SYSTEM, userPrompt: prompt })
          : await generateFitdogText({ systemInstruction: SYSTEM, userMessage: prompt, jsonMode: true, fastChat: true });
      model = generated.model;
      result = normalizeBreckenResult(parseGeminiJson<Record<string, unknown>>(generated.text, fallback), fallback);
    }
    const update = await db.from("brecken_assessments").update({ status: "analyzed", urgency_level: result.urgency, summary: result.summary, limitations: result.limitations, actions: result.actions, model_identifier: model, updated_at: new Date().toISOString() }).eq("id", assessment.id);
    dbError(update.error, "Unable to save assessment findings.");
    const findings = [
      ...result.observations.map((content) => ({ assessment_id: assessment.id, kind: "observation", content, media_id: mediaRow?.id ?? null, evidence_strength: mediaRow ? "partially_visible" : "not_assessable" })),
      ...result.limitations.map((content) => ({ assessment_id: assessment.id, kind: "limitation", content })),
      ...result.actions.map((content) => ({ assessment_id: assessment.id, kind: "action", content })),
      ...(urgency ? [{ assessment_id: assessment.id, kind: "escalation", content: result.actions[0] ?? "Seek emergency veterinary care." }] : [])
    ];
    if (findings.length) dbError((await db.from("brecken_assessment_findings").insert(findings)).error, "Unable to save findings.");
    await db.from("brecken_conversation_messages").insert([{ assessment_id: assessment.id, author_type: "staff", author_user_id: userId, content: concern || "Media-only assessment." }, { assessment_id: assessment.id, author_type: "brecken", content: result.summary }]);
    await db.from("brecken_usage_events").insert({ assessment_id: assessment.id, user_id: userId, event_type: `analysis_${analysisMode}`, provider_model: model, input_bytes: input.file?.size ?? null });
    return getBreckenAssessment(String(assessment.id), input.session);
  } catch (error) {
    if (storagePath && !mediaRow) await removePrivateBreckenMedia(storagePath).catch(() => undefined);
    await db.from("brecken_assessments").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", assessment.id);
    throw error;
  }
}

export async function getBreckenAssessment(id: string, session: AdminSession) {
  const db = getServiceSupabase(); const row = await ownedAssessment(db, id, actorId(session));
  if (!row) return null;
  const [mediaResult, findingsResult, messagesResult] = await Promise.all([
    db.from("brecken_assessment_media").select("*").eq("assessment_id", id).order("created_at"),
    db.from("brecken_assessment_findings").select("kind, content").eq("assessment_id", id).order("created_at"),
    db.from("brecken_conversation_messages").select("id, author_type, content, created_at").eq("assessment_id", id).order("created_at")
  ]);
  dbError(mediaResult.error, "Unable to load assessment media.");
  dbError(findingsResult.error, "Unable to load assessment findings.");
  dbError(messagesResult.error, "Unable to load assessment conversation.");
  const media = (mediaResult.data ?? []) as Record<string, unknown>[];
  const urls = await Promise.all(media.map((item) => signedBreckenMediaUrl(String(item.storage_path))));
  return mapAssessment(
    row,
    media,
    urls,
    (findingsResult.data ?? []) as Record<string, unknown>[],
    (messagesResult.data ?? []) as Record<string, unknown>[]
  );
}

export async function listBreckenAssessments(session: AdminSession) {
  const db = getServiceSupabase(); const userId = actorId(session);
  const { data, error } = await db.from("brecken_assessments").select("*").eq("created_by_user_id", userId).order("created_at", { ascending: false }).limit(50); dbError(error, "Unable to load assessment history.");
  const assessments = (data ?? []) as Record<string, unknown>[];
  if (!assessments.length) return [];
  const ids = assessments.map((row) => String(row.id));
  const [mediaResult, findingsResult] = await Promise.all([
    db.from("brecken_assessment_media").select("*").in("assessment_id", ids).order("created_at"),
    db.from("brecken_assessment_findings").select("assessment_id, kind, content").in("assessment_id", ids).order("created_at")
  ]);
  dbError(mediaResult.error, "Unable to load assessment media.");
  dbError(findingsResult.error, "Unable to load assessment findings.");
  const mediaByAssessment = groupRowsBy((mediaResult.data ?? []) as Record<string, unknown>[], "assessment_id");
  const findingsByAssessment = groupRowsBy((findingsResult.data ?? []) as Record<string, unknown>[], "assessment_id");
  return Promise.all(assessments.map(async (row) => {
    const id = String(row.id);
    const media = (mediaByAssessment.get(id) ?? []).slice(0, 1);
    return mapAssessment(row, media, await Promise.all(media.map((item) => signedBreckenMediaUrl(String(item.storage_path)))), findingsByAssessment.get(id) ?? []);
  }));
}

function groupRowsBy(rows: Array<Record<string, unknown>>, column: string) {
  const grouped = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const key = String(row[column] ?? "");
    if (!key) continue;
    const group = grouped.get(key) ?? [];
    group.push(row);
    grouped.set(key, group);
  }
  return grouped;
}

export async function addBreckenMessage(id: string, content: string, session: AdminSession) {
  const userId = actorId(session); const message = content.trim().slice(0, 2000); if (!message) throw new Error("Enter a follow-up message.");
  const db = getServiceSupabase(); if (!(await ownedAssessment(db, id, userId))) return null;
  const previousMessages = await db
    .from("brecken_conversation_messages")
    .select("author_type, content")
    .eq("assessment_id", id)
    .order("created_at", { ascending: false })
    .limit(10);
  dbError(previousMessages.error, "Unable to load the existing conversation.");
  dbError((await db.from("brecken_conversation_messages").insert({ assessment_id: id, author_type: "staff", author_user_id: userId, content: message })).error, "Unable to save your message.");
  const fallback = safeFallback(); let reply = fallback.summary;
  if (isGeminiConfigured()) {
    const context = ((previousMessages.data ?? []) as Array<{ author_type?: unknown; content?: unknown }>)
      .reverse()
      .map((item) => `${String(item.author_type ?? "staff")}: ${String(item.content ?? "").slice(0, 800)}`)
      .join("\n");
    const generated = await generateFitdogText({
      systemInstruction: SYSTEM,
      userMessage: `Existing assessment conversation (may be incomplete):\n${context || "No earlier messages."}\n\nFollow-up question: ${message}`,
      jsonMode: true,
      fastChat: true
    });
    reply = normalizeBreckenResult(parseGeminiJson<Record<string, unknown>>(generated.text, fallback), fallback).summary;
  }
  dbError((await db.from("brecken_conversation_messages").insert({ assessment_id: id, author_type: "brecken", content: reply })).error, "Unable to save Brecken’s reply.");
  return { reply };
}
