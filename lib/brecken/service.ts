import { createHash } from "node:crypto";
import type { AdminSession } from "@/lib/admin/session";
import { hasPermission } from "@/lib/admin/permissions";
import { getUserAccess } from "@/lib/admin/user-access";
import { isGeminiConfigured } from "@/lib/ai/geminiClient";
import { getServiceSupabase } from "@/lib/supabase/server";
import { BreckenRequestError, breckenUuid, decodeAssessmentPreferences, encodeAssessmentPreferences, type parseAssessmentPreferences } from "@/lib/brecken/assessment-input";
import { gingrAnimalIdForOpsDog } from "@/lib/brecken/authorized-context";
import { resolveBreckenDog } from "@/lib/brecken/dogs";
import { retrieveCanineMemory } from "@/lib/brecken/memory";
import { BRECKEN_ORCHESTRATION_PROMPT_VERSION, orchestrateBreckenAssessment } from "@/lib/brecken/orchestration";
import { deriveProactiveSignals, detectRecurringConcern } from "@/lib/brecken/proactive";
import { emergencyUrgency, safeFallback } from "@/lib/brecken/safety";
import { removePrivateBreckenMedia, signedBreckenMediaUrl, signedBreckenMediaUrls, uploadPrivateBreckenMedia, validateBreckenMedia } from "@/lib/brecken/storage";
import type { BreckenAnalysisMode, BreckenAssessmentSummary, BreckenConversationMessage, BreckenResult, BreckenReview } from "@/lib/brecken/types";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";

const PROMPT_VERSION = BRECKEN_ORCHESTRATION_PROMPT_VERSION;
const DRAFT_LIFETIME_MS = 15 * 60 * 1000;
type Db = ReturnType<typeof getServiceSupabase>;

async function actorId(session: AdminSession) {
  return resolveBreckenStaffId(getServiceSupabase(), session);
}
type AssessmentPreferences = ReturnType<typeof parseAssessmentPreferences>;

export function breckenSubmissionFingerprint(
  actor: string,
  submissionId: string | null,
  concern: string,
  dogId: string | undefined,
  preferences: AssessmentPreferences,
  media: Awaited<ReturnType<typeof validateBreckenMedia>> | null
) {
  const input = submissionId
    ? ["brecken-request-v1", actor, submissionId]
    : ["brecken-content-v1", actor, concern, dogId, preferences, media?.mimeType];
  const hash = createHash("sha256").update(JSON.stringify(input));
  if (!submissionId && media) hash.update(media.buffer);
  return hash.digest("hex");
}

function modeFor(mimeType?: string): BreckenAnalysisMode {
  return mimeType ? (mimeType.startsWith("video/") ? "video" : "image") : "text";
}
function dbError(error: { message?: string } | null, fallback: string) {
  if (error) throw new Error(error.message || fallback);
}
function stringList(value: unknown) { return Array.isArray(value) ? value.map(String).filter(Boolean) : []; }

async function saveConversationTurn(db: Db, assessmentId: string, userId: string, content: string, reply: string) {
  // Postgres gives a batch one transaction timestamp, so order the pair explicitly.
  const now = Date.now();
  const { error } = await db.from("brecken_conversation_messages").insert([
    { assessment_id: assessmentId, author_type: "staff", author_user_id: userId, content, created_at: new Date(now).toISOString() },
    { assessment_id: assessmentId, author_type: "brecken", content: reply, created_at: new Date(now + 1).toISOString() }
  ]);
  dbError(error, "Unable to save the assessment conversation.");
}

async function ownedAssessment(db: Db, id: string, userId: string) {
  const { data, error } = await db.from("brecken_assessments").select("*").eq("id", id).eq("created_by_user_id", userId).maybeSingle();
  dbError(error, "Unable to load assessment.");
  return data as Record<string, unknown> | null;
}

async function hasBreckenReviewPermission(db: Db, session: AdminSession, userId: string) {
  const access = await getUserAccess(db, userId, session.role, session.email);
  return hasPermission(access, "manage_ops_tasks");
}

function mapReview(row: Record<string, unknown>): BreckenReview {
  return {
    id: String(row.id),
    notes: String(row.notes ?? ""),
    reviewerUserId: row.reviewer_user_id ? String(row.reviewer_user_id) : null,
    reviewedAt: String(row.created_at)
  };
}

function mapAssessment(
  row: Record<string, unknown>,
  media: Array<Record<string, unknown>>,
  urls: Array<string | null>,
  findings: Array<Record<string, unknown>> = [],
  messages: Array<Record<string, unknown>> = [],
  reviewed = false
): BreckenAssessmentSummary {
  const result: BreckenResult = {
    summary: String(row.summary ?? "").trim(),
    observations: findings.filter((item) => item.kind === "observation").map((item) => String(item.content ?? "").trim()).filter(Boolean),
    limitations: stringList(row.limitations), actions: stringList(row.actions),
    urgency: String(row.urgency_level ?? "unable_to_assess") as BreckenResult["urgency"], followUp: "Continue the conversation with any additional context."
  };
  const preferences = findings
    .filter((item) => item.kind === "reported_context")
    .map((item) => decodeAssessmentPreferences(item.content))
    .find(Boolean);
  return {
    ...result, ...preferences, id: String(row.id), concern: String(row.concern ?? ""), dogExternalId: row.dog_external_id ? String(row.dog_external_id) : null,
    dogName: row.dog_name_snapshot ? String(row.dog_name_snapshot) : null, analysisMode: String(row.analysis_mode) as BreckenAnalysisMode,
    status: reviewed && row.status === "analyzed" ? "reviewed" : String(row.status) as BreckenAssessmentSummary["status"],
    createdAt: String(row.created_at),
    routeTier: row.route_tier ? String(row.route_tier) as NonNullable<BreckenAssessmentSummary["routeTier"]> : null,
    orchestration: row.orchestration && typeof row.orchestration === "object" ? row.orchestration as Record<string, unknown> : null,
    media: media.map((item, index) => ({ id: String(item.id), mimeType: String(item.mime_type), originalFilename: item.original_filename ? String(item.original_filename) : null, signedUrl: urls[index] ?? null })),
    messages: messages.map((item): BreckenConversationMessage => ({
      id: String(item.id),
      authorType: String(item.author_type) as BreckenConversationMessage["authorType"],
      content: String(item.content ?? ""),
      createdAt: String(item.created_at)
    }))
  };
}

type CreateAssessment = {
  session: AdminSession;
  concern: string;
  file: File | null;
  dogExternalId: string;
  submissionId: string;
  preferences: AssessmentPreferences;
  abortSignal?: AbortSignal;
};

async function replayAssessment(db: Db, userId: string, fingerprint: string, session: AdminSession) {
  const existing = await db.from("brecken_assessments").select("id,status,created_at").eq("created_by_user_id", userId).eq("request_fingerprint", fingerprint).maybeSingle();
  dbError(existing.error, "Unable to check duplicate submission.");
  if (!existing.data?.id) return null;
  if (existing.data.status === "draft") {
    const staleBefore = new Date(Date.now() - DRAFT_LIFETIME_MS).toISOString();
    if (String(existing.data.created_at) < staleBefore) {
      const staleId = String(existing.data.id);
      const media = await db.from("brecken_assessment_media").select("storage_path").eq("assessment_id", staleId);
      dbError(media.error, "Unable to check incomplete assessment media.");
      const removed = await db.from("brecken_assessments").delete()
        .eq("id", staleId).eq("created_by_user_id", userId).eq("status", "draft").lt("created_at", staleBefore).select("id");
      dbError(removed.error, "Unable to clear an expired submission.");
      if (removed.data?.length) {
        await Promise.all((media.data ?? []).map((item) => removePrivateBreckenMedia(String(item.storage_path)).catch(() => undefined)));
        return null;
      }
    }
    throw new BreckenRequestError("This assessment is still being processed. Check Assessment History or retry in a moment.", 409);
  }
  const assessment = await getBreckenAssessment(String(existing.data.id), session);
  if (!assessment) throw new Error("The saved assessment was unavailable.");
  return { assessment, created: false };
}

export async function createBreckenAssessment(input: CreateAssessment) {
  const userId = await actorId(input.session);
  const concern = input.concern.trim();
  if (concern.length > 2000) throw new BreckenRequestError("Observations must be 2,000 characters or fewer.");
  if (!concern && !input.file) throw new BreckenRequestError("Add an observation or choose media first.");
  const submissionId = breckenUuid(input.submissionId, "submission ID");
  const db = getServiceSupabase();

  // Replaying a browser submission doesn't re-upload media or request new inference.
  const browserFingerprint = submissionId
    ? breckenSubmissionFingerprint(userId, submissionId, concern, undefined, input.preferences, null)
    : null;
  if (browserFingerprint) {
    const replay = await replayAssessment(db, userId, browserFingerprint, input.session);
    if (replay) return replay;
  }

  const dog = await resolveBreckenDog(db, input.session, input.dogExternalId);
  const media = input.file ? await validateBreckenMedia(input.file) : null;
  const requestFingerprint = browserFingerprint ?? breckenSubmissionFingerprint(userId, null, concern, dog?.id, input.preferences, media);
  if (!browserFingerprint) {
    const replay = await replayAssessment(db, userId, requestFingerprint, input.session);
    if (replay) return replay;
  }

  const analysisMode = modeFor(media?.mimeType);
  const urgency = emergencyUrgency(concern);
  if (!urgency && !isGeminiConfigured()) {
    throw new BreckenRequestError("Brecken analysis is unavailable. Retry later or document the observation through your usual workflow.", 503);
  }

  const { data: created, error: createError } = await db.from("brecken_assessments").insert({
    created_by_user_id: userId,
    concern,
    dog_external_id: dog?.id ?? null,
    dog_name_snapshot: dog?.name ?? null,
    analysis_mode: analysisMode,
    urgency_level: urgency ?? "unable_to_assess",
    status: "draft",
    prompt_version: PROMPT_VERSION,
    request_fingerprint: requestFingerprint
  }).select("id").single();
  if (createError?.code === "23505") {
    const replay = await replayAssessment(db, userId, requestFingerprint, input.session);
    if (replay) return replay;
    throw new BreckenRequestError("The assessment request changed while processing. Try again.", 409);
  }
  dbError(createError, "Unable to create assessment.");
  const assessmentId = String(created?.id);
  let storagePath: string | null = null;
  let model: string | null = null;

  try {
    let mediaId: string | null = null;
    if (media && input.file) {
      storagePath = await uploadPrivateBreckenMedia(assessmentId, input.file, media.buffer, media.mimeType);
      const inserted = await db.from("brecken_assessment_media").insert({
        assessment_id: assessmentId, storage_path: storagePath, mime_type: media.mimeType,
        byte_size: input.file.size, original_filename: input.file.name.slice(0, 180)
      }).select("id").single();
      dbError(inserted.error, "Unable to record assessment media.");
      mediaId = String(inserted.data?.id);
    }

    const gingrAnimalId = dog?.gingrAnimalId?.trim() || null;
    const orchestrated = await orchestrateBreckenAssessment({
      db,
      userId,
      concern,
      assessmentType: input.preferences.assessmentType,
      focusAreas: input.preferences.focusAreas,
      gingrAnimalId,
      media: media ? { buffer: media.buffer, mimeType: media.mimeType } : null,
      compareMode: Boolean(gingrAnimalId),
      emergencyUrgency: urgency,
      assessmentId,
      abortSignal: input.abortSignal
    });
    model = orchestrated.model;
    const result = orchestrated.result;
    let recurringConcern = false;
    if (gingrAnimalId && concern.trim()) {
      try {
        const priorMemory = await retrieveCanineMemory(db, gingrAnimalId, 6);
        recurringConcern = detectRecurringConcern(
          concern,
          priorMemory.map((entry) => entry.content)
        );
      } catch {
        recurringConcern = false;
      }
    }
    const proactive = deriveProactiveSignals({
      urgency: result.urgency,
      hasMedia: Boolean(media),
      memoryAppended: orchestrated.trace.memoryAppended,
      concern,
      recurringConcern
    });

    const findings = [
      { assessment_id: assessmentId, kind: "reported_context", content: encodeAssessmentPreferences(input.preferences) },
      ...result.observations.map((content) => ({ assessment_id: assessmentId, kind: "observation", content, media_id: mediaId, evidence_strength: mediaId ? "partially_visible" : "not_assessable" })),
      ...result.limitations.map((content) => ({ assessment_id: assessmentId, kind: "limitation", content })),
      ...result.actions.map((content) => ({ assessment_id: assessmentId, kind: "action", content })),
      ...(urgency ? [{ assessment_id: assessmentId, kind: "escalation", content: result.actions[0] ?? "Seek emergency veterinary care." }] : []),
      ...proactive.map((signal) => ({
        assessment_id: assessmentId,
        kind: signal.requiresHumanGate ? "escalation" : "action",
        content: `[proactive:${signal.kind}] ${signal.message}`
      }))
    ];
    dbError((await db.from("brecken_assessment_findings").insert(findings)).error, "Unable to save findings.");
    await saveConversationTurn(db, assessmentId, userId, concern || "Media-only assessment.", result.summary);
    const orchestrationPayload = {
      ...orchestrated.trace,
      proactive,
      completed_at: new Date().toISOString()
    };
    const update = await db.from("brecken_assessments").update({
      status: "analyzed",
      urgency_level: result.urgency,
      summary: result.summary,
      limitations: result.limitations,
      actions: result.actions,
      model_identifier: model,
      route_tier: orchestrated.trace.route.tier,
      orchestration: orchestrationPayload,
      updated_at: new Date().toISOString()
    }).eq("id", assessmentId).eq("status", "draft").select("id").single();
    // route_tier/orchestration columns land with migration 124; fall back if not applied yet.
    if (update.error && /route_tier|orchestration/i.test(update.error.message || "")) {
      const legacy = await db.from("brecken_assessments").update({
        status: "analyzed",
        urgency_level: result.urgency,
        summary: result.summary,
        limitations: result.limitations,
        actions: result.actions,
        model_identifier: model,
        updated_at: new Date().toISOString()
      }).eq("id", assessmentId).eq("status", "draft").select("id").single();
      dbError(legacy.error, "Unable to save assessment findings.");
    } else {
      dbError(update.error, "Unable to save assessment findings.");
    }
  } catch (error) {
    // Release only this attempt's draft reservation. The foreign keys remove partial rows,
    // and an uncertain completion is never deleted because it no longer has draft status.
    const removed = await db.from("brecken_assessments").delete()
      .eq("id", assessmentId).eq("created_by_user_id", userId).eq("status", "draft").select("id");
    if (storagePath && removed.data?.length) await removePrivateBreckenMedia(storagePath).catch(() => undefined);
    throw error;
  }

  await db.from("brecken_usage_events").insert({
    assessment_id: assessmentId, user_id: userId, event_type: `analysis_${analysisMode}`, provider_model: model, input_bytes: input.file?.size ?? null
  });
  const assessment = await getBreckenAssessment(assessmentId, input.session);
  if (!assessment) throw new Error("The saved assessment was unavailable.");
  return { assessment, created: true };
}

export async function getBreckenAssessment(id: string, session: AdminSession) {
  const db = getServiceSupabase();
  const userId = await actorId(session);
  const row = await ownedAssessment(db, id, userId);
  if (!row) return null;
  const [mediaResult, findingsResult, messagesResult, reviewResult] = await Promise.all([
    db.from("brecken_assessment_media").select("*").eq("assessment_id", id).order("created_at"),
    db.from("brecken_assessment_findings").select("kind, content").eq("assessment_id", id).order("created_at"),
    db.from("brecken_conversation_messages").select("id, author_type, content, created_at").eq("assessment_id", id).order("created_at"),
    db.from("brecken_assessment_reviews").select("id, notes, reviewer_user_id, created_at")
      .eq("assessment_id", id).eq("decision", "reviewed").order("created_at", { ascending: false }).limit(1).maybeSingle()
  ]);
  dbError(mediaResult.error, "Unable to load assessment media.");
  dbError(findingsResult.error, "Unable to load assessment findings.");
  dbError(messagesResult.error, "Unable to load assessment conversation.");
  dbError(reviewResult.error, "Unable to load assessment review.");
  const media = (mediaResult.data ?? []) as Record<string, unknown>[];
  const review = reviewResult.data ? mapReview(reviewResult.data) : undefined;
  const [urls, canReview] = await Promise.all([
    Promise.all(media.map((item) => signedBreckenMediaUrl(String(item.storage_path)))),
    !review && row.status === "analyzed" ? hasBreckenReviewPermission(db, session, userId).catch(() => false) : Promise.resolve(false)
  ]);
  return {
    ...mapAssessment(
      row,
      media,
      urls,
      (findingsResult.data ?? []) as Record<string, unknown>[],
      (messagesResult.data ?? []) as Record<string, unknown>[],
      Boolean(review)
    ),
    canReview,
    review
  };
}

export async function recordBreckenReview(id: string, input: string, session: AdminSession) {
  const userId = await actorId(session);
  const notes = input.trim();
  if (!notes || notes.length > 2000) throw new BreckenRequestError("Enter review notes between 1 and 2,000 characters.");
  const db = getServiceSupabase();
  const assessment = await ownedAssessment(db, id, userId);
  if (!assessment) return null;
  if (!(await hasBreckenReviewPermission(db, session, userId))) throw new BreckenRequestError("Your role cannot record this assessment review.", 403);
  if (assessment.status !== "analyzed") throw new BreckenRequestError("Only a completed analysis can be reviewed.", 409);

  const previous = await db.from("brecken_assessment_reviews").select("id").eq("assessment_id", id).eq("decision", "reviewed").limit(1).maybeSingle();
  dbError(previous.error, "Unable to check existing assessment reviews.");
  if (previous.data) throw new BreckenRequestError("This assessment already has a recorded review.", 409);
  // The assessment UUID reserves one insert in the existing review table without a new constraint.
  const { error } = await db.from("brecken_assessment_reviews").insert({
    id, assessment_id: id, reviewer_user_id: userId, decision: "reviewed", notes
  });
  if (error?.code === "23505") throw new BreckenRequestError("This assessment already has a recorded review.", 409);
  dbError(error, "Unable to save the review.");
  return getBreckenAssessment(id, session);
}

export async function listBreckenAssessments(session: AdminSession, offset: number, limit: number) {
  const db = getServiceSupabase();
  const userId = await actorId(session);
  const { data, error } = await db.from("brecken_assessments").select("*").eq("created_by_user_id", userId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + limit);
  dbError(error, "Unable to load assessment history.");
  const hasMore = (data?.length ?? 0) > limit;
  const assessments = (data ?? []).slice(0, limit) as Record<string, unknown>[];
  if (!assessments.length) return { assessments: [], hasMore: false };
  const ids = assessments.map((row) => String(row.id));
  const [mediaResult, findingsResult, reviewResult] = await Promise.all([
    db.from("brecken_assessment_media").select("*").in("assessment_id", ids).order("created_at"),
    db.from("brecken_assessment_findings").select("assessment_id, kind, content").in("assessment_id", ids).order("created_at"),
    db.from("brecken_assessment_reviews").select("assessment_id").in("assessment_id", ids).eq("decision", "reviewed")
  ]);
  dbError(mediaResult.error, "Unable to load assessment media.");
  dbError(findingsResult.error, "Unable to load assessment findings.");
  dbError(reviewResult.error, "Unable to load review status.");
  const reviewed = new Set((reviewResult.data ?? []).map((item) => String(item.assessment_id)));
  const mediaByAssessment = groupRowsBy((mediaResult.data ?? []) as Record<string, unknown>[], "assessment_id");
  const findingsByAssessment = groupRowsBy((findingsResult.data ?? []) as Record<string, unknown>[], "assessment_id");
  const urls = await signedBreckenMediaUrls([...mediaByAssessment.values()].flatMap((items) => items.slice(0, 1).map((item) => String(item.storage_path))));
  const summaries = assessments.map((row) => {
    const id = String(row.id);
    const media = (mediaByAssessment.get(id) ?? []).slice(0, 1);
    return mapAssessment(row, media, media.map((item) => urls.get(String(item.storage_path)) ?? null), findingsByAssessment.get(id) ?? [], [], reviewed.has(id));
  });
  return { assessments: summaries, hasMore };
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
  const userId = await actorId(session);
  const message = content.trim();
  if (!message || message.length > 2000) throw new BreckenRequestError("Enter a follow-up between 1 and 2,000 characters.");
  const db = getServiceSupabase();
  const assessment = await ownedAssessment(db, id, userId);
  if (!assessment) return null;
  if (assessment.status === "draft") throw new BreckenRequestError("This assessment is still being processed.", 409);

  const urgency = emergencyUrgency(message);
  if (!urgency && !isGeminiConfigured()) {
    throw new BreckenRequestError("Brecken is unavailable. Try again later.", 503);
  }

  const previousMessages = await db.from("brecken_conversation_messages").select("author_type, content")
    .eq("assessment_id", id).order("created_at", { ascending: false }).limit(10);
  dbError(previousMessages.error, "Unable to load the existing conversation.");
  const context = ((previousMessages.data ?? []) as Array<{ author_type?: unknown; content?: unknown }>)
    .reverse()
    .map((item) => `${String(item.author_type ?? "staff")}: ${String(item.content ?? "").slice(0, 800)}`)
    .join("\n");

  const gingrAnimalId = await gingrAnimalIdForOpsDog(
    db,
    assessment.dog_external_id ? String(assessment.dog_external_id) : null
  );
  const orchestrated = await orchestrateBreckenAssessment({
    db,
    userId,
    concern: message,
    assessmentType: "observational",
    focusAreas: [],
    gingrAnimalId,
    media: null,
    followUp: true,
    conversationContext: context || "No earlier messages.",
    emergencyUrgency: urgency,
    assessmentId: id
  });
  const result = orchestrated.result;
  const reply = urgency
    ? [result.summary, ...result.actions].join(" ")
    : [result.summary, ...(result.urgency === "emergency" ? safeFallback("emergency").actions : [])].join(" ");
  await saveConversationTurn(db, id, userId, message, reply);
  return { reply };
}
