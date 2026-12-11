"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAdminJson } from "@/lib/http/fetch-admin-json";
import { humanizeUnknownError } from "@/lib/safe-url";
import type { TrainingManagementMetrics } from "@/lib/training-lms/service";
import {
  TRAINING_TARGET_DEPARTMENT_OPTIONS,
  TRAINING_TARGET_ROLE_OPTIONS
} from "@/lib/training-lms/target-options";
import { TrainingTargetMultiSelect } from "@/components/admin/team-engagement/training/TrainingTargetMultiSelect";
import "./training-lms.css";
import "./engagement-lms-workspace.css";

type ManageModule = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  status: string;
  required: boolean;
  duration_seconds: number;
  video_storage_path: string | null;
  video_mime_type: string | null;
  target_roles: string[];
  target_departments: string[];
  category_id: string | null;
};

type ManagePayload = {
  categories: { id: string; slug: string; label: string }[];
  modules: ManageModule[];
  metrics?: TrainingManagementMetrics;
  storageReady?: boolean;
  pagination?: { page: number; pageSize: number; total: number };
};

type PreviewPayload = {
  videoSignedUrl: string | null;
  posterSignedUrl?: string | null;
  videoMimeType: string | null;
  durationSeconds: number;
  title: string | null;
};

type TrainingUploadTarget = {
  storage_path?: string;
  signed_upload_url?: string;
};

const EMPTY_DRAFT = {
  id: "",
  title: "",
  slug: "",
  summary: "",
  status: "draft",
  durationSeconds: 0,
  required: true,
  targetRoles: [] as string[],
  targetDepartments: [] as string[],
  videoStoragePath: "",
  videoMimeType: "",
  categoryId: ""
};

const HERO_ART = "/assets/ruffops/team-engagement/analytics/illustration/fitdog_dog_promo_artwork.png";

export default function TrainingManagementPanel() {
  const [data, setData] = useState<ManagePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState({ ...EMPTY_DRAFT });
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [searchDebounced, setSearchDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setSearchDebounced(search.trim()), 300);
    return () => window.clearTimeout(handle);
  }, [search]);

  const load = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams({ view: "manage", page: String(page) });
    if (statusFilter) params.set("status", statusFilter);
    if (searchDebounced) params.set("search", searchDebounced);
    const { ok, body } = await fetchAdminJson<ManagePayload & { error?: string }>(
      `/api/admin/training-lms?${params.toString()}`
    );
    if (!ok) {
      setError(body.error ?? "Unable to load training management.");
      return;
    }
    setData(body);
  }, [page, searchDebounced, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = data?.metrics;

  const loadPreview = useCallback(
    async (input: { moduleId?: string; storagePath?: string; videoMimeType?: string }) => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const { ok, body } = await fetchAdminJson<{ preview?: PreviewPayload; error?: string }>("/api/admin/training-lms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "management_preview_playback",
            moduleId: input.moduleId,
            storagePath: input.storagePath,
            videoMimeType: input.videoMimeType ?? null
          })
        });
        if (!ok || !body.preview?.videoSignedUrl) {
          throw new Error(body.error ?? "Unable to load video preview.");
        }
        setPreview(body.preview);
      } catch (err) {
        setPreview(null);
        setPreviewError(humanizeUnknownError(err, "Video preview failed."));
      } finally {
        setPreviewLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedId) {
      void loadPreview({ moduleId: selectedId });
      return;
    }
    if (draft.videoStoragePath) {
      void loadPreview({ storagePath: draft.videoStoragePath, videoMimeType: draft.videoMimeType });
      return;
    }
    setPreview(null);
    setPreviewError(null);
  }, [selectedId, draft.videoStoragePath, draft.videoMimeType, loadPreview]);

  function applyModuleToDraft(module: ManageModule) {
    setSelectedId(module.id);
    setDraft({
      id: module.id,
      title: module.title,
      slug: module.slug,
      summary: module.summary ?? "",
      status: module.status,
      durationSeconds: module.duration_seconds,
      required: module.required,
      targetRoles: [...module.target_roles],
      targetDepartments: [...module.target_departments],
      videoStoragePath: module.video_storage_path ?? "",
      videoMimeType: module.video_mime_type ?? "",
      categoryId: module.category_id ?? ""
    });
    setMessage(null);
  }

  function resetDraft() {
    setSelectedId(null);
    setDraft({ ...EMPTY_DRAFT });
    setPreview(null);
    setMessage(null);
  }

  async function saveModule() {
    setMessage(null);
    if (draft.status === "published" && !draft.videoStoragePath) {
      setMessage("Upload a training video before publishing this module.");
      return;
    }
    try {
      const { ok, body } = await fetchAdminJson<{ error?: string }>("/api/admin/training-lms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_module",
          id: draft.id || undefined,
          title: draft.title,
          slug: draft.slug || draft.title,
          summary: draft.summary,
          status: draft.status,
          durationSeconds: Number(draft.durationSeconds),
          required: draft.required,
          categoryId: draft.categoryId || null,
          targetRoles: draft.targetRoles,
          targetDepartments: draft.targetDepartments,
          videoStoragePath: draft.videoStoragePath || null,
          videoMimeType: draft.videoMimeType || null
        })
      });
      if (!ok) throw new Error(body.error ?? "Save failed.");
      setMessage("Module saved.");
      setSelectedId(null);
      setDraft({ ...EMPTY_DRAFT, categoryId: draft.categoryId });
      await load();
    } catch (err) {
      setMessage(humanizeUnknownError(err, "Save failed."));
    }
  }

  async function uploadVideo(file: File) {
    setMessage(null);
    const mimeType = file.type.toLowerCase() || "video/mp4";
    if (!mimeType.startsWith("video/")) {
      setMessage("Choose a video file.");
      return;
    }
    if (!file.size || file.size > 250 * 1024 * 1024) {
      setMessage("Choose a video file that is no larger than 250MB.");
      return;
    }

    setUploadingVideo(true);
    try {
      const { ok, body } = await fetchAdminJson<{ upload?: TrainingUploadTarget; error?: string }>(
        "/api/admin/training-lms",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare_upload",
            fileName: file.name,
            mimeType,
            fileSize: file.size,
            kind: "video"
          })
        }
      );
      const target = body.upload;
      if (!ok || !target?.signed_upload_url || !target.storage_path) {
        throw new Error(body.error ?? "Unable to prepare video upload.");
      }

      const response = await fetch(target.signed_upload_url, {
        method: "PUT",
        headers: { "Content-Type": mimeType },
        body: file
      });
      if (!response.ok) throw new Error(`Video upload failed (${response.status}).`);

      setDraft((current) => ({
        ...current,
        videoStoragePath: target.storage_path!,
        videoMimeType: mimeType,
        title: current.title || file.name.replace(/\.[^.]+$/, "")
      }));
      setSelectedId(null);
      setMessage("Video uploaded to private storage. Save the module to attach it.");
    } catch (uploadError) {
      setMessage(humanizeUnknownError(uploadError, "Video upload failed."));
    } finally {
      setUploadingVideo(false);
    }
  }

  function exportCsv() {
    window.open("/api/admin/training-lms?view=export", "_blank", "noopener,noreferrer");
  }

  const pagination = data?.pagination;
  const totalPages = useMemo(
    () => (pagination ? Math.max(1, Math.ceil(pagination.total / pagination.pageSize)) : 1),
    [pagination]
  );

  function onVideoMetadata() {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const seconds = Math.round(el.duration * 10) / 10;
    setDraft((current) => (current.durationSeconds > 0 ? current : { ...current, durationSeconds: seconds }));
  }

  if (data?.storageReady === false) {
    return (
      <p className="admin-muted">
        Training LMS storage is not ready. Apply migration <code>supabase/migrations/125_training_lms.sql</code> in
        Supabase, then refresh.
      </p>
    );
  }

  return (
    <div className="engagement-workspace te-training" data-testid="training-lms-management">
      <div className="eg-lms-hero">
        <div className="eg-lms-hero__copy">
          <h2 className="eg-lms-hero__title">Training LMS</h2>
          <p className="eg-lms-hero__lede">
            Publish Fitdog training modules, assignments, and completion reporting. Management preview does not record
            staff completion.
          </p>
        </div>
        <img className="eg-lms-hero__art" src={HERO_ART} alt="" />
      </div>

      {error ? <p className="admin-error">{error}</p> : null}

      {metrics ? (
        <div className="eg-metrics" aria-label="Training metrics">
          <MetricCard label="Total modules" value={metrics.totalModules} />
          <MetricCard label="Published" value={metrics.publishedModules} />
          <MetricCard label="Drafts" value={metrics.draftModules} />
          <MetricCard label="Archived" value={metrics.archivedModules} />
          <MetricCard label="Completions" value={metrics.totalCompletions} hint="All verified staff completions" />
          <MetricCard
            label="Completion rate"
            value={metrics.completionRatePercent == null ? "—" : `${metrics.completionRatePercent}%`}
            hint={`Denominator: ${metrics.assignmentSlots} assignment slots (${metrics.activeStaffCount} active staff; dept-only targets need role+dept mapping)`}
          />
        </div>
      ) : null}

      <div className="eg-toolbar">
        <button type="button" className="eg-ghost" onClick={() => void load()}>
          Refresh
        </button>
        <button type="button" className="eg-ghost" onClick={() => void exportCsv()}>
          Export completions CSV
        </button>
        <button type="button" className="eg-primary" onClick={() => resetDraft()}>
          Create module
        </button>
      </div>

      <div className="eg-content">
        <nav className="eg-card" aria-label="Training LMS sections">
          <ul className="eg-lms-subnav">
            <li>
              <button type="button" className={!statusFilter ? "is-active" : ""} onClick={() => { setStatusFilter(""); setPage(1); }}>
                All modules
              </button>
            </li>
            <li>
              <button
                type="button"
                className={statusFilter === "published" ? "is-active" : ""}
                onClick={() => { setStatusFilter("published"); setPage(1); }}
              >
                Published
              </button>
            </li>
            <li>
              <button
                type="button"
                className={statusFilter === "draft" ? "is-active" : ""}
                onClick={() => { setStatusFilter("draft"); setPage(1); }}
              >
                Drafts
              </button>
            </li>
            <li>
              <button
                type="button"
                className={statusFilter === "archived" ? "is-active" : ""}
                onClick={() => { setStatusFilter("archived"); setPage(1); }}
              >
                Archived
              </button>
            </li>
          </ul>
        </nav>

        <div className="min-w-0">
          <section className="eg-card te-training-player-shell">
            <p className="admin-muted text-sm mb-2">
              Categories are organizational defaults only. Publish a module only after its video is in private storage.
              Assignment is by role or department. Set at least one target before publishing; leave both blank only for
              drafts. Individual accounts cannot be targeted. Knowledge checks stay in legacy Staff Training.
            </p>
            <div className="eg-editor">
              <div className="grid gap-2 md:grid-cols-2">
                <label className="text-sm">
                  Title
                  <input className="admin-input w-full" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
                </label>
                <label className="text-sm">
                  Slug
                  <input className="admin-input w-full" value={draft.slug} onChange={(e) => setDraft((d) => ({ ...d, slug: e.target.value }))} />
                </label>
                <label className="text-sm md:col-span-2">
                  Summary
                  <textarea className="admin-input w-full" rows={2} value={draft.summary} onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))} />
                </label>
                <label className="text-sm">
                  Category
                  <select className="admin-input w-full" value={draft.categoryId} onChange={(e) => setDraft((d) => ({ ...d, categoryId: e.target.value }))}>
                    <option value="">—</option>
                    {(data?.categories ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Status
                  <select className="admin-input w-full" value={draft.status} onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))}>
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                    <option value="archived">Archived</option>
                  </select>
                </label>
                <label className="text-sm">
                  Duration (seconds)
                  <input
                    className="admin-input w-full"
                    type="number"
                    min={0}
                    value={draft.durationSeconds}
                    onChange={(e) => setDraft((d) => ({ ...d, durationSeconds: Number(e.target.value) }))}
                  />
                  <span className="admin-muted text-xs">Auto-filled from video metadata when empty.</span>
                </label>
                <div className="md:col-span-2">
                  <TrainingTargetMultiSelect
                    label="Target roles"
                    options={TRAINING_TARGET_ROLE_OPTIONS}
                    selected={draft.targetRoles}
                    onChange={(targetRoles) => setDraft((d) => ({ ...d, targetRoles }))}
                  />
                </div>
                <div className="md:col-span-2">
                  <TrainingTargetMultiSelect
                    label="Target departments"
                    options={TRAINING_TARGET_DEPARTMENT_OPTIONS}
                    selected={draft.targetDepartments}
                    onChange={(targetDepartments) => setDraft((d) => ({ ...d, targetDepartments }))}
                  />
                </div>
                <label className="text-sm md:col-span-2">
                  Training video (MP4, WebM, or MOV; up to 250MB)
                  <input
                    className="admin-input w-full"
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    disabled={uploadingVideo}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void uploadVideo(file);
                    }}
                  />
                  <span className="admin-muted block mt-1">
                    {uploadingVideo
                      ? "Uploading video…"
                      : draft.videoStoragePath
                        ? "Video uploaded and ready to attach when you save this module."
                        : "Upload a private video before publishing the module."}
                  </span>
                  {draft.videoStoragePath ? (
                    <button
                      type="button"
                      className="eg-ghost mt-2 text-sm"
                      onClick={() => {
                        if (
                          !window.confirm(
                            "Remove this video from the draft? The file stays in private storage until you save a replacement."
                          )
                        ) {
                          return;
                        }
                        setDraft((d) => ({ ...d, videoStoragePath: "", videoMimeType: "" }));
                        setPreview(null);
                      }}
                    >
                      Remove video from draft
                    </button>
                  ) : null}
                </label>
                <button type="button" className="admin-btn md:col-span-2 justify-self-start" disabled={uploadingVideo} onClick={() => void saveModule()}>
                  {draft.id ? "Update module" : "Save module"}
                </button>
              </div>

              <ManagementVideoPreview
                preview={preview}
                previewError={previewError}
                previewLoading={previewLoading}
                videoRef={videoRef}
                onMetadata={onVideoMetadata}
                title={preview?.title ?? draft.title}
              />
            </div>
            {message ? <p className="text-sm mt-2">{message}</p> : null}
          </section>

          <section className="eg-card mt-3">
            <input
              className="admin-input w-full eg-search mb-2"
              placeholder="Search modules"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              aria-label="Search modules"
            />
            <ManagementModulesTable
              modules={data?.modules ?? []}
              selectedId={selectedId}
              onSelect={(module) => applyModuleToDraft(module)}
              onPreview={(module) => applyModuleToDraft(module)}
              onArchive={(module) => {
                applyModuleToDraft(module);
                setDraft((d) => ({ ...d, status: "archived" }));
              }}
            />
            {pagination && pagination.total > pagination.pageSize ? (
              <div className="eg-toolbar mt-2">
                <button type="button" className="eg-ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Previous
                </button>
                <span className="admin-muted text-sm">
                  Page {page} of {totalPages}
                </span>
                <button type="button" className="eg-ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="eg-card">
      <div className="eg-metric__label">{label}</div>
      <div className="eg-metric__value">{value}</div>
      {hint ? <div className="eg-metric__hint">{hint}</div> : null}
    </div>
  );
}

function ManagementVideoPreview({
  preview,
  previewError,
  previewLoading,
  videoRef,
  onMetadata,
  title
}: {
  preview: PreviewPayload | null;
  previewError: string | null;
  previewLoading: boolean;
  videoRef: React.RefObject<HTMLVideoElement>;
  onMetadata: () => void;
  title: string;
}) {
  if (previewLoading) {
    return <div className="eg-video eg-video--empty">Loading preview…</div>;
  }
  if (previewError) {
    return <div className="eg-video eg-video--empty admin-error">{previewError}</div>;
  }
  if (!preview?.videoSignedUrl) {
    return (
      <div className="eg-video eg-video--empty">
        Select a module with an uploaded video, or upload a video in the editor, to preview playback. Management preview
        does not mark training complete.
      </div>
    );
  }
  return (
    <div>
      <p className="text-sm font-semibold mb-1">{title || "Preview"}</p>
      <video
        ref={videoRef}
        key={preview.videoSignedUrl}
        className="eg-video"
        controls
        playsInline
        preload="metadata"
        poster={preview.posterSignedUrl ?? undefined}
        onLoadedMetadata={onMetadata}
        onError={() => {
          /* codec errors surface via previewError on next load */
        }}
      >
        <source src={preview.videoSignedUrl} type={preview.videoMimeType ?? undefined} />
      </video>
      <p className="te-training-notice mt-2">Preview only — no completion or checkpoints are recorded for managers.</p>
    </div>
  );
}

function ManagementModulesTable({
  modules,
  selectedId,
  onSelect,
  onPreview,
  onArchive
}: {
  modules: ManageModule[];
  selectedId: string | null;
  onSelect: (module: ManageModule) => void;
  onPreview: (module: ManageModule) => void;
  onArchive: (module: ManageModule) => void;
}) {
  return (
    <div className="eg-table-wrap">
      <table className="eg-table te-training-mgmt-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Status</th>
            <th>Video</th>
            <th>Targets</th>
          </tr>
        </thead>
        <tbody>
          {modules.map((module) => (
            <tr key={module.id} className={selectedId === module.id ? "is-selected" : ""}>
              <td>
                <button type="button" className="eg-ghost" onClick={() => onSelect(module)}>
                  {module.title}
                </button>
              </td>
              <td>
                {module.status}
                {module.status !== "archived" ? (
                  <button
                    type="button"
                    className="eg-ghost ml-2 text-xs"
                    onClick={() => onArchive(module)}
                  >
                    Archive
                  </button>
                ) : null}
              </td>
              <td>
                {module.video_storage_path ? (
                  <button type="button" className="eg-table__thumb" aria-label={`Preview ${module.title}`} onClick={() => onPreview(module)}>
                    ▶
                  </button>
                ) : (
                  "—"
                )}
              </td>
              <td>{[...module.target_roles, ...module.target_departments].join(", ") || "All participating staff"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}