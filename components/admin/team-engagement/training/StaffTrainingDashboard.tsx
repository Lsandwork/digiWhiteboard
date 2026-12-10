"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAdminJson } from "@/lib/http/fetch-admin-json";
import { humanizeUnknownError } from "@/lib/safe-url";
import { TRAINING_CHECKPOINT_INTERVAL_SECONDS } from "@/lib/training-lms/constants";
import "./training-lms.css";

type ModuleItem = {
  id: string;
  title: string;
  summary: string | null;
  duration_seconds: number;
  required: boolean;
  completedAt: string | null;
  videoSignedUrl: string | null;
  posterSignedUrl: string | null;
  progress: { maxVerifiedPositionSeconds: number; playingCheckpointCount: number } | null;
};

type DashboardPayload = {
  storageReady: boolean;
  modules: ModuleItem[];
  checkpointIntervalSeconds: number;
  categories: { slug: string; label: string }[];
};

export default function StaffTrainingDashboard() {
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [maxVerified, setMaxVerified] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastCheckpointRef = useRef(0);
  const checkpointBusy = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { ok, body } = await fetchAdminJson<DashboardPayload & { error?: string }>(
        "/api/admin/training-lms?view=dashboard"
      );
      if (!ok) throw new Error(body.error ?? "Unable to load training.");
      setPayload(body);
      setActiveId((prev) => prev ?? body.modules[0]?.id ?? null);
    } catch (err) {
      setError(humanizeUnknownError(err, "Unable to load training."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = useMemo(() => payload?.modules.find((m) => m.id === activeId) ?? null, [payload, activeId]);

  useEffect(() => {
    setMaxVerified(active?.progress?.maxVerifiedPositionSeconds ?? 0);
    lastCheckpointRef.current = 0;
  }, [active?.id, active?.progress?.maxVerifiedPositionSeconds]);

  async function post(action: string, extra?: Record<string, unknown>) {
    if (!active) throw new Error("No training module selected.");
    const { ok, body } = await fetchAdminJson<Record<string, unknown> & { error?: string }>("/api/admin/training-lms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, moduleId: active.id, ...extra })
    });
    if (!ok) throw new Error(body?.error ?? "Training action failed.");
    return body ?? {};
  }

  async function sendCheckpoint(position: number, isPlaying: boolean) {
    if (!active || checkpointBusy.current) return;
    checkpointBusy.current = true;
    try {
      const body = await post("checkpoint", { positionSeconds: position, isPlaying, playbackRate: 1 });
      const next = Number(body.maxVerifiedPositionSeconds ?? maxVerified);
      setMaxVerified(next);
      if (body.canComplete) setStatus("Verified watch complete — you can mark training finished.");
    } catch (err) {
      const video = videoRef.current;
      if (video && maxVerified > 0) video.currentTime = Math.min(video.currentTime, maxVerified);
      setStatus(humanizeUnknownError(err, "Checkpoint rejected."));
    } finally {
      checkpointBusy.current = false;
    }
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || !active?.videoSignedUrl) return;
    const t = video.currentTime;
    if (!video.paused && t > maxVerified + 2.5) {
      video.currentTime = maxVerified;
      return;
    }
    const bucket = Math.floor(t / (payload?.checkpointIntervalSeconds ?? TRAINING_CHECKPOINT_INTERVAL_SECONDS));
    if (bucket > 0 && bucket !== lastCheckpointRef.current && !video.paused) {
      lastCheckpointRef.current = bucket;
      void sendCheckpoint(t, true);
    }
  }

  async function startPlayback() {
    if (!active) return;
    setStatus(null);
    await post("start_session");
  }

  async function completeTraining() {
    try {
      await post("complete");
      setStatus("Training marked complete.");
      await load();
    } catch (err) {
      setStatus(humanizeUnknownError(err, "Could not complete training."));
    }
  }

  if (loading) return <p className="admin-muted">Loading Training…</p>;
  if (error) return <p className="admin-error">{error}</p>;
  if (!payload?.storageReady) {
    return (
      <p className="admin-muted">
        Training LMS storage is not ready. Apply migration{" "}
        <code>supabase/migrations/125_training_lms.sql</code> in Supabase, then refresh.
      </p>
    );
  }

  return (
    <div className="te-training">
      <header>
        <h2 className="admin-page-title">Training</h2>
        <p className="admin-page-subtitle">
          Mandatory videos use server-verified checkpoints every ~{payload.checkpointIntervalSeconds}s while playing.
          Forward seeking into unwatched sections is blocked in the player and on the server.
        </p>
      </header>

      {!payload.modules.length ? (
        <p className="admin-muted">No published training is assigned to your role or department yet.</p>
      ) : (
        <div className="te-training-grid">
          <nav aria-label="Training modules">
            <ul className="te-training-module-list">
              {payload.modules.map((module) => (
                <li key={module.id}>
                  <button
                    type="button"
                    className={[
                      "te-training-module-btn",
                      activeId === module.id ? "is-active" : "",
                      module.completedAt ? "is-done" : ""
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => setActiveId(module.id)}
                  >
                    <span className="font-medium">{module.title}</span>
                    {module.required ? <span className="block text-xs opacity-70">Required</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          {active ? (
            <article className="te-training-player-shell te-training-player">
              <h3 className="admin-section-title">{active.title}</h3>
              {active.summary ? <p className="admin-muted text-sm">{active.summary}</p> : null}
              {active.videoSignedUrl ? (
                <video
                  ref={videoRef}
                  controls
                  playsInline
                  preload="metadata"
                  poster={active.posterSignedUrl ?? undefined}
                  src={active.videoSignedUrl}
                  onPlay={() => void startPlayback()}
                  onSeeking={(e) => {
                    const el = e.currentTarget;
                    if (el.currentTime > maxVerified + 2.5) el.currentTime = maxVerified;
                  }}
                  onTimeUpdate={onTimeUpdate}
                  onEnded={() => setStatus("Video ended — use “Mark complete” after verified checkpoints.")}
                />
              ) : (
                <p className="te-training-notice">
                  Video will appear here when management publishes a module with a file in private Supabase Storage (
                  <code>training-lms-videos</code>). Your browser loads a short-lived signed URL; bytes do not pass through
                  the Worker.
                </p>
              )}
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className="admin-btn" disabled={Boolean(active.completedAt)} onClick={() => void completeTraining()}>
                  Mark complete
                </button>
              </div>
              {status ? <p className="text-sm mt-2">{status}</p> : null}
              <p className="te-training-notice mt-2">Verified position: {maxVerified.toFixed(1)}s</p>
            </article>
          ) : null}
        </div>
      )}
    </div>
  );
}