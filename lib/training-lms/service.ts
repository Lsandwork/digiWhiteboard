import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchPersonalStaffEmailNotification } from "@/lib/staff/admin-ops";
import {
  TRAINING_CHECKPOINT_INTERVAL_SECONDS,
  TRAINING_LIST_PAGE_SIZE,
  TRAINING_MAX_SEEK_SLACK_SECONDS
} from "@/lib/training-lms/constants";
import {
  applyCheckpoint,
  assertModuleContentAnchor,
  canCompleteTraining,
  isReplayCheckpoint,
  mergeConcurrentCheckpointWinner,
  TrainingPlaybackError,
  type SessionPlaybackState
} from "@/lib/training-lms/playback";
import {
  assertTrainingAssignmentScope,
  canExportTrainingLms,
  canManageTrainingLms,
  moduleMatchesAssignee
} from "@/lib/training-lms/permissions";
import {
  createTrainingSignedPlaybackUrl,
  createTrainingSignedUpload,
  moduleContentAnchor,
  trainingContentFingerprint,
  validateTrainingModuleVideo
} from "@/lib/training-lms/storage";
import type { TrainingModuleRow, TrainingSessionRow } from "@/lib/training-lms/types";
import type { EngagementActor } from "@/lib/team-engagement/types";

type Db = SupabaseClient;

function mapModule(row: Record<string, unknown>): TrainingModuleRow {
  return {
    id: String(row.id),
    category_id: row.category_id ? String(row.category_id) : null,
    slug: String(row.slug),
    title: String(row.title),
    summary: row.summary ? String(row.summary) : null,
    duration_seconds: Number(row.duration_seconds ?? 0),
    min_watch_ratio: Number(row.min_watch_ratio ?? 0.95),
    video_storage_path: row.video_storage_path ? String(row.video_storage_path) : null,
    video_mime_type: row.video_mime_type ? String(row.video_mime_type) : null,
    poster_storage_path: row.poster_storage_path ? String(row.poster_storage_path) : null,
    status: String(row.status) as TrainingModuleRow["status"],
    required: Boolean(row.required),
    sort_order: Number(row.sort_order ?? 0),
    target_roles: (row.target_roles as string[]) ?? [],
    target_departments: (row.target_departments as string[]) ?? [],
    published_at: row.published_at ? String(row.published_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at)
  };
}

function mapSession(row: Record<string, unknown>): TrainingSessionRow {
  return {
    id: String(row.id),
    admin_user_id: String(row.admin_user_id),
    module_id: String(row.module_id),
    started_at: String(row.started_at),
    updated_at: String(row.updated_at),
    max_verified_position_seconds: Number(row.max_verified_position_seconds ?? 0),
    last_checkpoint_at: row.last_checkpoint_at ? String(row.last_checkpoint_at) : null,
    last_checkpoint_position_seconds: Number(row.last_checkpoint_position_seconds ?? 0),
    checkpoint_count: Number(row.checkpoint_count ?? 0),
    playing_checkpoint_count: Number(row.playing_checkpoint_count ?? 0),
    module_content_anchor: String(row.module_content_anchor ?? ""),
    completed_at: row.completed_at ? String(row.completed_at) : null
  };
}

function sessionPlaybackState(session: TrainingSessionRow): SessionPlaybackState {
  return {
    maxVerifiedPositionSeconds: session.max_verified_position_seconds,
    lastCheckpointPositionSeconds: session.last_checkpoint_position_seconds,
    lastCheckpointAt: session.last_checkpoint_at ? new Date(session.last_checkpoint_at) : null,
    lastCheckpointWasPlaying:
      session.last_checkpoint_position_seconds + TRAINING_MAX_SEEK_SLACK_SECONDS >= session.max_verified_position_seconds,
    checkpointCount: session.checkpoint_count,
    playingCheckpointCount: session.playing_checkpoint_count
  };
}

async function persistCheckpoint(
  db: Db,
  session: TrainingSessionRow,
  next: SessionPlaybackState,
  now: Date
): Promise<TrainingSessionRow> {
  const patch = {
    max_verified_position_seconds: next.maxVerifiedPositionSeconds,
    last_checkpoint_position_seconds: next.lastCheckpointPositionSeconds,
    last_checkpoint_at: next.lastCheckpointAt?.toISOString() ?? null,
    checkpoint_count: next.checkpointCount,
    playing_checkpoint_count: next.playingCheckpointCount,
    updated_at: now.toISOString()
  };
  const { data, error } = await db
    .from("training_lms_playback_sessions")
    .update(patch)
    .eq("id", session.id)
    .eq("max_verified_position_seconds", session.max_verified_position_seconds)
    .eq("checkpoint_count", session.checkpoint_count)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (data) return mapSession(data as Record<string, unknown>);

  const latest = await getSession(db, session.admin_user_id, session.module_id);
  if (!latest) throw new TrainingPlaybackError("Training session was lost. Start again.", "session_conflict");
  const merged = mergeConcurrentCheckpointWinner(sessionPlaybackState(latest), next);
  const { data: retry, error: retryError } = await db
    .from("training_lms_playback_sessions")
    .update({
      ...patch,
      max_verified_position_seconds: merged.maxVerifiedPositionSeconds,
      checkpoint_count: merged.checkpointCount,
      playing_checkpoint_count: merged.playingCheckpointCount
    })
    .eq("id", latest.id)
    .select("*")
    .single();
  if (retryError || !retry) {
    throw new TrainingPlaybackError("Could not save checkpoint. Try again.", "session_conflict");
  }
  return mapSession(retry as Record<string, unknown>);
}

async function storageReady(db: Db) {
  const { error } = await db.from("training_lms_modules").select("id").limit(1);
  if (error?.code === "42P01" || error?.code === "PGRST205") return false;
  return !error;
}

async function listCategories(db: Db) {
  const { data, error } = await db.from("training_lms_categories").select("*").order("sort_order");
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  return data ?? [];
}

async function getModule(db: Db, moduleId: string) {
  const { data, error } = await db.from("training_lms_modules").select("*").eq("id", moduleId).maybeSingle();
  if (error) throw error;
  return data ? mapModule(data as Record<string, unknown>) : null;
}

async function getModuleBySlug(db: Db, slug: string) {
  const { data, error } = await db.from("training_lms_modules").select("*").eq("slug", slug).maybeSingle();
  if (error) throw error;
  return data ? mapModule(data as Record<string, unknown>) : null;
}

async function getSession(db: Db, adminUserId: string, moduleId: string) {
  const { data, error } = await db
    .from("training_lms_playback_sessions")
    .select("*")
    .eq("admin_user_id", adminUserId)
    .eq("module_id", moduleId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapSession(data as Record<string, unknown>) : null;
}

async function getCompletion(db: Db, adminUserId: string, moduleId: string) {
  const { data, error } = await db
    .from("training_lms_completions")
    .select("*")
    .eq("admin_user_id", adminUserId)
    .eq("module_id", moduleId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function logActivity(db: Db, event: {
  adminUserId: string;
  moduleId?: string | null;
  eventType: string;
  detail?: Record<string, unknown>;
}) {
  await db.from("training_lms_activity_events").insert({
    admin_user_id: event.adminUserId,
    module_id: event.moduleId ?? null,
    event_type: event.eventType,
    detail: event.detail ?? {}
  });
}

async function attachPlaybackUrls(module: TrainingModuleRow) {
  const [videoUrl, posterUrl] = await Promise.all([
    createTrainingSignedPlaybackUrl(module.video_storage_path),
    createTrainingSignedPlaybackUrl(module.poster_storage_path)
  ]);
  return { ...module, videoSignedUrl: videoUrl, posterSignedUrl: posterUrl };
}

export async function trainingStaffDashboard(
  db: Db,
  actor: EngagementActor,
  params: { page?: number; pageSize?: number }
) {
  const ready = await storageReady(db);
  if (!ready) {
    return { storageReady: false, categories: [], modules: [], checkpointIntervalSeconds: TRAINING_CHECKPOINT_INTERVAL_SECONDS };
  }
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(TRAINING_LIST_PAGE_SIZE, Math.max(1, params.pageSize ?? TRAINING_LIST_PAGE_SIZE));
  const offset = (page - 1) * pageSize;

  const [categories, { data: modulesRaw, error }, completions, sessions] = await Promise.all([
    listCategories(db),
    db.from("training_lms_modules").select("*").eq("status", "published").order("sort_order").range(offset, offset + pageSize - 1),
    db.from("training_lms_completions").select("module_id, completed_at").eq("admin_user_id", actor.userId),
    db.from("training_lms_playback_sessions").select("module_id, max_verified_position_seconds, playing_checkpoint_count").eq(
      "admin_user_id",
      actor.userId
    )
  ]);
  if (error) throw error;

  const completionByModule = new Map((completions.data ?? []).map((r) => [String((r as { module_id: string }).module_id), String((r as { completed_at: string }).completed_at)]));
  const sessionByModule = new Map(
    (sessions.data ?? []).map((r) => [
      String((r as { module_id: string }).module_id),
      {
        maxVerified: Number((r as { max_verified_position_seconds?: number }).max_verified_position_seconds ?? 0),
        playingCheckpoints: Number((r as { playing_checkpoint_count?: number }).playing_checkpoint_count ?? 0)
      }
    ])
  );

  const assignee = { legacyRole: actor.legacyRole, departments: actor.departments };
  const modules = [];
  for (const row of modulesRaw ?? []) {
    const module = mapModule(row as Record<string, unknown>);
    if (!moduleMatchesAssignee(module, assignee)) continue;
    const decorated = await attachPlaybackUrls(module);
    const completedAt = completionByModule.get(module.id) ?? null;
    const session = sessionByModule.get(module.id);
    modules.push({
      ...decorated,
      completedAt,
      progress: session
        ? {
            maxVerifiedPositionSeconds: session.maxVerified,
            playingCheckpointCount: session.playingCheckpoints
          }
        : null
    });
  }

  return {
    storageReady: true,
    categories,
    modules,
    pagination: { page, pageSize },
    checkpointIntervalSeconds: TRAINING_CHECKPOINT_INTERVAL_SECONDS,
    canManage: canManageTrainingLms(actor),
    canExport: canExportTrainingLms(actor)
  };
}

export async function trainingStartSession(db: Db, actor: EngagementActor, moduleId: string) {
  const module = await getModule(db, moduleId);
  if (!module || !moduleMatchesAssignee(module, { legacyRole: actor.legacyRole, departments: actor.departments })) {
    throw new TrainingPlaybackError("Training module not found.", "invalid_position");
  }
  const existing = await getCompletion(db, actor.userId, moduleId);
  if (existing) throw new TrainingPlaybackError("You already completed this training.", "already_completed");

  const anchor = moduleContentAnchor(module);
  const prior = await getSession(db, actor.userId, moduleId);
  const now = new Date().toISOString();
  if (prior) {
    assertModuleContentAnchor(prior.module_content_anchor, anchor);
    return { session: prior, module: await attachPlaybackUrls(module) };
  }

  const { data, error } = await db
    .from("training_lms_playback_sessions")
    .insert({
      admin_user_id: actor.userId,
      module_id: moduleId,
      started_at: now,
      updated_at: now,
      module_content_anchor: anchor
    })
    .select("*")
    .single();
  if (error) throw error;
  await logActivity(db, { adminUserId: actor.userId, moduleId, eventType: "session_started" });
  return { session: mapSession(data as Record<string, unknown>), module: await attachPlaybackUrls(module) };
}

export async function trainingCheckpoint(
  db: Db,
  actor: EngagementActor,
  body: { moduleId: string; positionSeconds: number; isPlaying: boolean; playbackRate?: number }
) {
  const module = await getModule(db, body.moduleId);
  if (!module) throw new TrainingPlaybackError("Training module not found.", "invalid_position");
  if (await getCompletion(db, actor.userId, body.moduleId)) {
    throw new TrainingPlaybackError("You already completed this training.", "already_completed");
  }

  const anchor = moduleContentAnchor(module);
  let session = await getSession(db, actor.userId, body.moduleId);
  if (!session) {
    await trainingStartSession(db, actor, body.moduleId);
    session = await getSession(db, actor.userId, body.moduleId);
  }
  if (!session) throw new Error("Unable to start training session.");
  assertModuleContentAnchor(session.module_content_anchor, anchor);

  const now = new Date();
  const input = {
    positionSeconds: body.positionSeconds,
    isPlaying: body.isPlaying,
    playbackRate: body.playbackRate
  };
  const priorState = sessionPlaybackState(session);
  const replay = isReplayCheckpoint(priorState, input, now);
  const next = applyCheckpoint(priorState, input, now, module.duration_seconds);

  const saved = await persistCheckpoint(db, session, next, now);

  if (!replay) {
    await logActivity(db, {
      adminUserId: actor.userId,
      moduleId: body.moduleId,
      eventType: "checkpoint",
      detail: { position: body.positionSeconds, playing: body.isPlaying }
    });
  }

  const completionCheck = canCompleteTraining({
    durationSeconds: module.duration_seconds,
    minWatchRatio: module.min_watch_ratio,
    maxVerifiedPositionSeconds: saved.max_verified_position_seconds,
    playingCheckpointCount: saved.playing_checkpoint_count
  });

  return {
    session: saved,
    maxVerifiedPositionSeconds: saved.max_verified_position_seconds,
    canComplete: completionCheck.ok,
    completeBlockedReason: completionCheck.ok ? null : completionCheck.reason,
    idempotent: replay
  };
}

export async function trainingComplete(
  db: Db,
  actor: EngagementActor,
  body: { moduleId: string; fromVideoEnded?: boolean }
) {
  if (body.fromVideoEnded) {
    throw new TrainingPlaybackError(
      "Video end does not complete training. Submit completion after verified watch checkpoints.",
      "inactive_playback"
    );
  }
  const module = await getModule(db, body.moduleId);
  if (!module) throw new TrainingPlaybackError("Training module not found.", "invalid_position");
  const session = await getSession(db, actor.userId, body.moduleId);
  if (!session) throw new TrainingPlaybackError("Start the training video before completing.", "inactive_playback");
  assertModuleContentAnchor(session.module_content_anchor, moduleContentAnchor(module));

  const check = canCompleteTraining({
    durationSeconds: module.duration_seconds,
    minWatchRatio: module.min_watch_ratio,
    maxVerifiedPositionSeconds: session.max_verified_position_seconds,
    playingCheckpointCount: session.playing_checkpoint_count
  });
  if (!check.ok) {
    throw new TrainingPlaybackError("Verified watch time is not complete yet.", "insufficient_watch");
  }

  const completedAt = new Date().toISOString();
  const { error: completionError } = await db.from("training_lms_completions").upsert(
    {
      admin_user_id: actor.userId,
      module_id: body.moduleId,
      session_id: session.id,
      verified_position_seconds: session.max_verified_position_seconds,
      completed_at: completedAt
    },
    { onConflict: "admin_user_id,module_id" }
  );
  if (completionError) throw completionError;

  await db
    .from("training_lms_playback_sessions")
    .update({ completed_at: completedAt, updated_at: completedAt })
    .eq("id", session.id);

  await logActivity(db, { adminUserId: actor.userId, moduleId: body.moduleId, eventType: "completion" });

  try {
    if (actor.email.includes("@")) {
      await dispatchPersonalStaffEmailNotification(
        db,
        {
          eventType: "updated",
          sourceTable: "training_lms",
          sourceId: body.moduleId,
          sourceTab: "management_support",
          title: "Training completed",
          body: `You completed “${module.title}”.`,
          priority: "Normal",
          actor: actor.name,
          dedupeKey: `training_lms:complete:${actor.userId}:${body.moduleId}`
        },
        actor.email
      );
    }
  } catch {
    /* notifications are best-effort */
  }

  return { ok: true, completedAt };
}

export type TrainingManagementMetrics = {
  /** All rows in training_lms_modules */
  totalModules: number;
  publishedModules: number;
  draftModules: number;
  archivedModules: number;
  /** Rows in training_lms_completions */
  totalCompletions: number;
  /**
   * completions / assignmentSlots × 100, where assignmentSlots is the sum over published
   * modules of staff accounts that match target_roles/target_departments (blank targets = all active staff).
   */
  completionRatePercent: number | null;
  assignmentSlots: number;
  activeStaffCount: number;
};

type StaffAssigneeRow = { legacyRole: string; departments: string[] };

function mapStaffAssignee(row: Record<string, unknown>): StaffAssigneeRow {
  const role = String(row.role ?? "");
  return { legacyRole: role, departments: [] };
}

async function listActiveStaffAssignees(db: Db): Promise<StaffAssigneeRow[]> {
  const { data, error } = await db.from("admin_users").select("role, status").neq("status", "inactive");
  if (error) throw error;
  return (data ?? []).map((row) => mapStaffAssignee(row as Record<string, unknown>));
}

function assignmentSlotsForModule(module: TrainingModuleRow, staff: StaffAssigneeRow[]) {
  if (module.status !== "published") return 0;
  return staff.filter((member) => moduleMatchesAssignee(module, member)).length;
}

export async function trainingManagementMetrics(db: Db): Promise<TrainingManagementMetrics> {
  const [modulesRes, completionsRes, staff] = await Promise.all([
    db.from("training_lms_modules").select("id, status, target_roles, target_departments"),
    db.from("training_lms_completions").select("id", { count: "exact", head: true }),
    listActiveStaffAssignees(db)
  ]);
  if (modulesRes.error) throw modulesRes.error;
  if (completionsRes.error) throw completionsRes.error;

  const rows = (modulesRes.data ?? []) as Array<Record<string, unknown>>;
  let publishedModules = 0;
  let draftModules = 0;
  let archivedModules = 0;
  let assignmentSlots = 0;
  for (const row of rows) {
    const status = String(row.status ?? "");
    const module = {
      status,
      target_roles: (row.target_roles as string[]) ?? [],
      target_departments: (row.target_departments as string[]) ?? []
    } as TrainingModuleRow;
    if (status === "published") publishedModules += 1;
    else if (status === "draft") draftModules += 1;
    else if (status === "archived") archivedModules += 1;
    assignmentSlots += assignmentSlotsForModule(module, staff);
  }

  const totalCompletions = completionsRes.count ?? 0;
  const completionRatePercent =
    assignmentSlots > 0 ? Math.round((totalCompletions / assignmentSlots) * 1000) / 10 : null;

  return {
    totalModules: rows.length,
    publishedModules,
    draftModules,
    archivedModules,
    totalCompletions,
    completionRatePercent,
    assignmentSlots,
    activeStaffCount: staff.length
  };
}

export async function trainingManagementList(
  db: Db,
  params: {
    page?: number;
    status?: string;
    search?: string;
    sort?: "updated_at" | "title" | "status";
    sortDir?: "asc" | "desc";
  }
) {
  const page = Math.max(1, params.page ?? 1);
  const offset = (page - 1) * TRAINING_LIST_PAGE_SIZE;
  const sort = params.sort ?? "updated_at";
  const ascending = params.sortDir === "asc";
  let query = db.from("training_lms_modules").select("*", { count: "exact" }).order(sort, { ascending });
  if (params.status) query = query.eq("status", params.status);
  const search = params.search?.trim();
  if (search) {
    const pattern = `%${search.replace(/[%_]/g, "")}%`;
    query = query.or(`title.ilike.${pattern},slug.ilike.${pattern}`);
  }
  const { data, error, count } = await query.range(offset, offset + TRAINING_LIST_PAGE_SIZE - 1);
  if (error) throw error;
  const categories = await listCategories(db);
  const metrics = await trainingManagementMetrics(db);
  return {
    categories,
    modules: (data ?? []).map((row) => mapModule(row as Record<string, unknown>)),
    pagination: { page, pageSize: TRAINING_LIST_PAGE_SIZE, total: count ?? 0 },
    metrics,
    storageReady: await storageReady(db)
  };
}

/** Management preview only — never creates playback_sessions or completions. */
export async function trainingManagementPreviewPlayback(
  db: Db,
  actor: EngagementActor,
  input: { moduleId?: string; storagePath?: string; videoMimeType?: string | null }
) {
  if (!canManageTrainingLms(actor)) {
    throw new Error("You do not have access to preview training videos.");
  }
  if (input.moduleId) {
    const module = await getModule(db, input.moduleId);
    if (!module) throw new Error("Training module not found.");
    if (!module.video_storage_path) throw new Error("This module has no training video yet.");
    await validateTrainingModuleVideo(db, module.video_storage_path, module.video_mime_type);
    const decorated = await attachPlaybackUrls(module);
    return {
      preview: true as const,
      moduleId: module.id,
      title: module.title,
      videoSignedUrl: decorated.videoSignedUrl,
      posterSignedUrl: decorated.posterSignedUrl,
      videoMimeType: module.video_mime_type,
      durationSeconds: module.duration_seconds
    };
  }
  const storagePath = input.storagePath?.trim();
  if (!storagePath) throw new Error("moduleId or storagePath is required.");
  await validateTrainingModuleVideo(db, storagePath, input.videoMimeType ?? null);
  const videoSignedUrl = await createTrainingSignedPlaybackUrl(storagePath);
  if (!videoSignedUrl) throw new Error("Unable to sign playback URL for this video.");
  return {
    preview: true as const,
    moduleId: null,
    title: null,
    videoSignedUrl,
    posterSignedUrl: null,
    videoMimeType: input.videoMimeType ?? null,
    durationSeconds: 0
  };
}

export async function trainingSaveModule(
  db: Db,
  actor: EngagementActor,
  body: Record<string, unknown>
) {
  assertTrainingAssignmentScope(body);
  const id = body.id ? String(body.id) : null;
  const slug = String(body.slug ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 96);
  if (!slug) throw new Error("Slug is required.");

  const patch = {
    category_id: body.categoryId ? String(body.categoryId) : null,
    slug,
    title: String(body.title ?? "").trim(),
    summary: body.summary ? String(body.summary) : null,
    duration_seconds: Number(body.durationSeconds ?? 0),
    min_watch_ratio: Number(body.minWatchRatio ?? 0.95),
    video_storage_path: body.videoStoragePath ? String(body.videoStoragePath) : null,
    video_mime_type: body.videoMimeType ? String(body.videoMimeType) : null,
    poster_storage_path: body.posterStoragePath ? String(body.posterStoragePath) : null,
    status: (body.status as string) || "draft",
    required: body.required !== false,
    sort_order: Number(body.sortOrder ?? 0),
    target_roles: Array.isArray(body.targetRoles) ? body.targetRoles.map(String) : [],
    target_departments: Array.isArray(body.targetDepartments) ? body.targetDepartments.map(String) : [],
    updated_by_user_id: actor.userId,
    updated_at: new Date().toISOString(),
    published_at:
      body.status === "published"
        ? body.publishedAt
          ? String(body.publishedAt)
          : new Date().toISOString()
        : null
  };
  if (!patch.title) throw new Error("Title is required.");
  if (patch.status === "published" && !patch.video_storage_path) {
    throw new Error("Upload a training video before publishing this module.");
  }
  if (patch.video_storage_path) {
    await validateTrainingModuleVideo(db, patch.video_storage_path, patch.video_mime_type);
  }
  if (patch.status === "published" && patch.target_roles.length === 0 && patch.target_departments.length === 0) {
    throw new Error(
      "Set at least one target role or department before publishing. Blank targets assign all staff with Training access."
    );
  }

  if (id) {
    const { data, error } = await db.from("training_lms_modules").update(patch).eq("id", id).select("*").single();
    if (error) throw error;
    await logActivity(db, { adminUserId: actor.userId, moduleId: id, eventType: "management_update", detail: { action: "save" } });
    return mapModule(data as Record<string, unknown>);
  }

  const { data, error } = await db
    .from("training_lms_modules")
    .insert({ ...patch, created_by_user_id: actor.userId })
    .select("*")
    .single();
  if (error) throw error;
  await logActivity(db, {
    adminUserId: actor.userId,
    moduleId: String((data as { id: string }).id),
    eventType: "management_update",
    detail: { action: "create" }
  });
  return mapModule(data as Record<string, unknown>);
}

export async function trainingPrepareUpload(body: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  kind: "video" | "poster";
}) {
  return createTrainingSignedUpload(body);
}

export async function trainingReportCsv(db: Db, actor: EngagementActor) {
  const { data: modules, error: modErr } = await db.from("training_lms_modules").select("id,slug,title,required,status");
  if (modErr) throw modErr;
  const { data: completions, error: compErr } = await db
    .from("training_lms_completions")
    .select("admin_user_id,module_id,completed_at,verified_position_seconds");
  if (compErr) throw compErr;
  const { data: users, error: userErr } = await db.from("admin_users").select("id,email,full_name,role");
  if (userErr) throw userErr;

  const userById = new Map((users ?? []).map((u) => [String((u as { id: string }).id), u as Record<string, unknown>]));
  const moduleById = new Map((modules ?? []).map((m) => [String((m as { id: string }).id), m as Record<string, unknown>]));

  const lines = [
    ["employee_id", "email", "name", "role", "module_slug", "module_title", "completed_at", "verified_position_seconds"].join(",")
  ];
  for (const row of completions ?? []) {
    const user = userById.get(String((row as { admin_user_id: string }).admin_user_id));
    const mod = moduleById.get(String((row as { module_id: string }).module_id));
    lines.push(
      [
        String((row as { admin_user_id: string }).admin_user_id),
        csvEscape(String(user?.email ?? "")),
        csvEscape(String(user?.full_name ?? "")),
        csvEscape(String(user?.role ?? "")),
        csvEscape(String(mod?.slug ?? "")),
        csvEscape(String(mod?.title ?? "")),
        String((row as { completed_at: string }).completed_at ?? ""),
        String((row as { verified_position_seconds?: number }).verified_position_seconds ?? "")
      ].join(",")
    );
  }
  return {
    filename: `training-lms-completions-${trainingContentFingerprint([actor.userId, new Date().toISOString().slice(0, 10)])}.csv`,
    body: lines.join("\n")
  };
}

function csvEscape(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export async function getTrainingModuleDetail(db: Db, actor: EngagementActor, moduleId: string) {
  const module = await getModule(db, moduleId);
  if (!module) return null;
  if (!canManageTrainingLms(actor) && !moduleMatchesAssignee(module, { legacyRole: actor.legacyRole, departments: actor.departments })) {
    return null;
  }
  return attachPlaybackUrls(module);
}
