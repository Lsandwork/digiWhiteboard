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

const EMPTY_DRAFT = {
  title: "",
  slug: "",
  summary: "",
  status: "draft",
  durationSeconds: 0,
  required: true,
  targetRoles: "",
  targetDepartments: ""
};

export default function TrainingManagementPanel() {
  const [data, setData] = useState<ManagePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState({ ...EMPTY_DRAFT, categoryId: "" });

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
            .filter(Boolean)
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
          Categories are organizational defaults only. Publish modules when video upload paths are set (signed URL delivery).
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
        </div>
        <button type="button" className="admin-btn mt-3" onClick={() => void saveModule()}>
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
                  {[...module.target_roles, ...module.target_departments].join(", ") || "All staff"}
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