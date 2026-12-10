"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchAdminJson } from "@/lib/http/fetch-admin-json";
import { humanizeUnknownError } from "@/lib/safe-url";
import "./training-lms.css";

type ManagePayload = {
  categories: { id: string; slug: string; label: string }[];
  modules: Array<{
    id: string;
    slug: string;
    title: string;
    status: string;
    required: boolean;
    duration_seconds: number;
    video_storage_path: string | null;
    target_roles: string[];
    target_departments: string[];
  }>;
};

type TrainingUploadTarget = {
  storage_path?: string;
  signed_upload_url?: string;
};

const EMPTY_DRAFT = {
  title: "",
  slug: "",
  summary: "",
  status: "draft",
  durationSeconds: 0,
  required: true,
  targetRoles: "",
  targetDepartments: "",
  videoStoragePath: "",
  videoMimeType: ""
};

export default function TrainingManagementPanel() {
  const [data, setData] = useState<ManagePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState({ ...EMPTY_DRAFT, categoryId: "" });
  const [uploadingVideo, setUploadingVideo] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const { ok, body } = await fetchAdminJson<ManagePayload & { error?: string }>("/api/admin/training-lms?view=manage");
    if (!ok) {
      setError(body.error ?? "Unable to load training management.");
      return;
    }
    setData(body);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
          title: draft.title,
          slug: draft.slug || draft.title,
          summary: draft.summary,
          status: draft.status,
          durationSeconds: Number(draft.durationSeconds),
          required: draft.required,
          categoryId: draft.categoryId || null,
          targetRoles: draft.targetRoles
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          targetDepartments: draft.targetDepartments
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          videoStoragePath: draft.videoStoragePath || null,
          videoMimeType: draft.videoMimeType || null
        })
      });
      if (!ok) throw new Error(body.error ?? "Save failed.");
      setMessage("Module saved.");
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
      setMessage("Video uploaded to private storage. Save the module to attach it.");
    } catch (uploadError) {
      setMessage(humanizeUnknownError(uploadError, "Video upload failed."));
    } finally {
      setUploadingVideo(false);
    }
  }

  async function exportCsv() {
    window.open("/api/admin/training-lms?view=export", "_blank", "noopener,noreferrer");
  }

  return (
    <div className="te-training">
      <EngagementHeader />
      {error ? <p className="admin-error">{error}</p> : null}
      <div className="flex flex-wrap gap-2 mb-3">
        <button type="button" className="admin-btn-secondary" onClick={() => void load()}>
          Refresh
        </button>
        <button type="button" className="admin-btn-secondary" onClick={() => void exportCsv()}>
          Export completions CSV
        </button>
      </div>
      <section className="te-training-player-shell">
        <h3 className="admin-section-title">Create or update module</h3>
        <p className="admin-muted text-sm mb-2">
          Categories are organizational defaults only. Publish a module only after its video is in private storage.
          Assignment is by role or department. Set at least one target before publishing; leave both blank only for
          drafts. Individual accounts cannot be targeted. Knowledge checks stay in legacy Staff Training.
        </p>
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
          </label>
          <label className="text-sm">
            Target roles (comma-separated)
            <input className="admin-input w-full" value={draft.targetRoles} onChange={(e) => setDraft((d) => ({ ...d, targetRoles: e.target.value }))} />
          </label>
          <label className="text-sm md:col-span-2">
            Target departments (comma-separated)
            <input
              className="admin-input w-full"
              value={draft.targetDepartments}
              onChange={(e) => setDraft((d) => ({ ...d, targetDepartments: e.target.value }))}
            />
          </label>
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
          </label>
        </div>
        <button type="button" className="admin-btn mt-3" disabled={uploadingVideo} onClick={() => void saveModule()}>
          Save module
        </button>
        {message ? <p className="text-sm mt-2">{message}</p> : null}
      </section>

      <section>
        <h3 className="admin-section-title">Modules</h3>
        <table className="te-training-mgmt-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Video</th>
              <th>Targets</th>
            </tr>
          </thead>
          <tbody>
            {(data?.modules ?? []).map((module) => (
              <tr key={module.id}>
                <td>{module.title}</td>
                <td>{module.status}</td>
                <td>{module.video_storage_path ? "Uploaded" : "—"}</td>
                <td>
                  {[...module.target_roles, ...module.target_departments].join(", ") || "All participating staff"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function EngagementHeader() {
  return (
    <header>
      <h2 className="admin-page-title">Training LMS</h2>
      <p className="admin-page-subtitle">Publish Fitdog training modules, assignments, and completion reporting.</p>
    </header>
  );
}
