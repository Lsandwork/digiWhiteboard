import { NextResponse } from "next/server";
import { loadEngagementContext } from "@/lib/team-engagement/authorize";
import { TrainingPlaybackError } from "@/lib/training-lms/playback";
import { assertTrainingPermission, TrainingAssignmentError } from "@/lib/training-lms/permissions";
import {
  trainingCheckpoint,
  trainingComplete,
  trainingManagementList,
  trainingManagementPreviewPlayback,
  trainingPrepareUpload,
  trainingReportCsv,
  trainingSaveModule,
  trainingStaffDashboard,
  trainingStartSession,
  getTrainingModuleDetail
} from "@/lib/training-lms/service";

const NO_STORE = { "Cache-Control": "no-store" };

function playbackError(error: unknown) {
  if (error instanceof TrainingPlaybackError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: 400, headers: NO_STORE });
  }
  if (error instanceof TrainingAssignmentError) {
    return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
  }
  const message = error instanceof Error ? error.message : "Training request failed.";
  return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
}

export async function handleTrainingLmsGet(request: Request) {
  const loaded = await loadEngagementContext(request);
  if (!loaded.ok) return loaded.response;
  const { context } = loaded;
  const url = new URL(request.url);
  const view = url.searchParams.get("view") ?? "dashboard";

  if (view === "export") {
    const gate = assertTrainingPermission(context.actor, "export");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    try {
      const report = await trainingReportCsv(context.supabase, context.actor);
      return new Response(report.body, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${report.filename}"`,
          "Cache-Control": "no-store"
        }
      });
    } catch (error) {
      return playbackError(error);
    }
  }

  if (view === "manage") {
    const gate = assertTrainingPermission(context.actor, "manage");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    try {
      const data = await trainingManagementList(context.supabase, {
        page: Number(url.searchParams.get("page") ?? 1),
        status: url.searchParams.get("status") ?? undefined,
        search: url.searchParams.get("search") ?? undefined,
        sort: (url.searchParams.get("sort") as "updated_at" | "title" | "status" | null) ?? undefined,
        sortDir: (url.searchParams.get("sortDir") as "asc" | "desc" | null) ?? undefined
      });
      return NextResponse.json(data, { headers: NO_STORE });
    } catch (error) {
      return playbackError(error);
    }
  }

  if (view === "module") {
    const gate = assertTrainingPermission(context.actor, "view");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    const moduleId = url.searchParams.get("moduleId");
    if (!moduleId) return NextResponse.json({ error: "moduleId is required." }, { status: 400, headers: NO_STORE });
    try {
      const module = await getTrainingModuleDetail(context.supabase, context.actor, moduleId);
      if (!module) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
      return NextResponse.json({ module }, { headers: NO_STORE });
    } catch (error) {
      return playbackError(error);
    }
  }

  const gate = assertTrainingPermission(context.actor, "view");
  if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
  try {
    const data = await trainingStaffDashboard(context.supabase, context.actor, {
      page: Number(url.searchParams.get("page") ?? 1)
    });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (error) {
    return playbackError(error);
  }
}

export async function handleTrainingLmsPost(request: Request) {
  const loaded = await loadEngagementContext(request);
  if (!loaded.ok) return loaded.response;
  const { context } = loaded;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  const action = String(body.action ?? "");

  if (action === "prepare_upload") {
    const gate = assertTrainingPermission(context.actor, "manage");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    try {
      const upload = await trainingPrepareUpload({
        fileName: String(body.fileName ?? "video.mp4"),
        mimeType: String(body.mimeType ?? "video/mp4"),
        fileSize: Number(body.fileSize ?? 0),
        kind: body.kind === "poster" ? "poster" : "video"
      });
      return NextResponse.json({ ok: true, upload }, { headers: NO_STORE });
    } catch (error) {
      return playbackError(error);
    }
  }

  if (action === "management_preview_playback") {
    const gate = assertTrainingPermission(context.actor, "manage");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    try {
      const preview = await trainingManagementPreviewPlayback(context.supabase, context.actor, {
        moduleId: body.moduleId ? String(body.moduleId) : undefined,
        storagePath: body.storagePath ? String(body.storagePath) : undefined,
        videoMimeType: body.videoMimeType != null ? String(body.videoMimeType) : null
      });
      return NextResponse.json({ ok: true, preview }, { headers: NO_STORE });
    } catch (error) {
      return playbackError(error);
    }
  }

  if (action === "save_module") {
    const gate = assertTrainingPermission(context.actor, "manage");
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: 403, headers: NO_STORE });
    try {
      const module = await trainingSaveModule(context.supabase, context.actor, body);
      return NextResponse.json({ ok: true, module }, { headers: NO_STORE });
    } catch (error) {
      return playbackError(error);
    }
  }

  const viewGate = assertTrainingPermission(context.actor, "view");
  if (!viewGate.ok) return NextResponse.json({ error: viewGate.message }, { status: 403, headers: NO_STORE });

  const moduleId = String(body.moduleId ?? "");
  if (!moduleId) return NextResponse.json({ error: "moduleId is required." }, { status: 400, headers: NO_STORE });

  try {
    if (action === "start_session") {
      const data = await trainingStartSession(context.supabase, context.actor, moduleId);
      return NextResponse.json(data, { headers: NO_STORE });
    }
    if (action === "checkpoint") {
      const data = await trainingCheckpoint(context.supabase, context.actor, {
        moduleId,
        positionSeconds: Number(body.positionSeconds ?? 0),
        isPlaying: Boolean(body.isPlaying),
        playbackRate: body.playbackRate != null ? Number(body.playbackRate) : undefined
      });
      return NextResponse.json({ ok: true, ...data }, { headers: NO_STORE });
    }
    if (action === "complete") {
      const data = await trainingComplete(context.supabase, context.actor, {
        moduleId,
        fromVideoEnded: Boolean(body.fromVideoEnded)
      });
      return NextResponse.json(data, { headers: NO_STORE });
    }
    if (action === "complete_on_ended") {
      return playbackError(
        new TrainingPlaybackError("Video end does not complete training.", "inactive_playback")
      );
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400, headers: NO_STORE });
  } catch (error) {
    return playbackError(error);
  }
}