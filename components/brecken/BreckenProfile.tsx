"use client";

import { useEffect, useRef, useState } from "react";
import { PawPrint } from "lucide-react";
import type { BreckenAssessmentSummary } from "@/lib/brecken/types";
import {
  assessmentTimeline,
  dogAssessments,
  mergeOpenedAssessment,
  timelineLabel,
  type RecordedFeedback
} from "./intelligence-view";

type Dog = { id: string; name: string; breed?: string | null };
type PhotoState = "idle" | "loading" | "missing" | "error" | string;
type BodyState = "idle" | "loading" | "ready" | "forbidden" | "failed";

type BodyCheckView = {
  id: string;
  dogName: string;
  inspectedAt: string;
  severity: string;
  followUpStatus: string;
  notes: string | null;
  findings: string[];
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function findingLabels(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || !("label" in item)) return [];
    const label = text(item.label);
    return label ? [label] : [];
  });
}

function readBodyChecks(payload: unknown, dogName: string): BodyCheckView[] {
  if (!payload || typeof payload !== "object" || !("reports" in payload) || !Array.isArray(payload.reports)) return [];
  const wanted = dogName.trim().toLocaleLowerCase();
  return payload.reports.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const name = text("dogName" in row ? row.dogName : "");
    if (!name || name.toLocaleLowerCase() !== wanted) return [];
    const id = text("id" in row ? row.id : "");
    if (!id) return [];
    return [{
      id,
      dogName: name,
      inspectedAt: text("inspectedAt" in row ? row.inspectedAt : ""),
      severity: text("severity" in row ? row.severity : "") || "unspecified",
      followUpStatus: text("followUpStatus" in row ? row.followUpStatus : "") || "unspecified",
      notes: text("notes" in row ? row.notes : "") || null,
      findings: [
        ...findingLabels("ears" in row ? row.ears : []),
        ...findingLabels("nails" in row ? row.nails : []),
        ...findingLabels("bodyGrooming" in row ? row.bodyGrooming : []),
        ...findingLabels("bodyPhysical" in row ? row.bodyPhysical : [])
      ]
    }];
  });
}

export function BreckenProfile({
  dog,
  active,
  assessments,
  opened,
  feedback,
  onOpen,
  onChooseDog
}: {
  dog: Dog | null;
  active: boolean;
  assessments: BreckenAssessmentSummary[];
  opened: BreckenAssessmentSummary | null;
  feedback: RecordedFeedback[];
  onOpen: (id: string) => void;
  onChooseDog: () => void;
}) {
  const [photo, setPhoto] = useState<PhotoState>("idle");
  const [bodyState, setBodyState] = useState<BodyState>("idle");
  const [bodyError, setBodyError] = useState("");
  const [checks, setChecks] = useState<BodyCheckView[]>([]);
  const [bodyAttempt, setBodyAttempt] = useState(0);
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const photoFor = useRef<string | null>(null);
  const bodyFor = useRef<string | null>(null);

  useEffect(() => {
    if (!active || !dog || photoFor.current === dog.id) return;
    const controller = new AbortController();
    const dogId = dog.id;
    const urls: string[] = [];
    const timer = window.setTimeout(() => setPhoto("loading"), 0);
    async function load() {
      try {
        const response = await fetch(`/api/brecken/dogs/${encodeURIComponent(dogId)}/photo`, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          photoFor.current = dogId;
          setPhoto("missing");
          return;
        }
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) {
          photoFor.current = dogId;
          setPhoto("missing");
          return;
        }
        const url = URL.createObjectURL(blob);
        urls.push(url);
        if (controller.signal.aborted) return;
        photoFor.current = dogId;
        setPhoto(url);
      } catch {
        if (!controller.signal.aborted) setPhoto("error");
      }
    }
    void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (photoFor.current !== dogId) urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [active, dog?.id, photoAttempt]);

  useEffect(() => {
    if (!active || !dog?.name) return;
    const key = `${dog.name}:${bodyAttempt}`;
    if (bodyFor.current === key) return;
    const controller = new AbortController();
    const dogName = dog.name;
    const timer = window.setTimeout(() => {
      setBodyState("loading");
      setBodyError("");
    }, 0);
    async function load() {
      try {
        const response = await fetch(`/api/admin/body-checks/reports?q=${encodeURIComponent(dogName)}&limit=25`, { signal: controller.signal, cache: "no-store" });
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (controller.signal.aborted) return;
        bodyFor.current = key;
        if (response.status === 401 || response.status === 403) {
          setChecks([]);
          setBodyState("forbidden");
          return;
        }
        if (!response.ok) {
          setChecks([]);
          setBodyError(payload.error || "Body checks could not be loaded.");
          setBodyState("failed");
          return;
        }
        setChecks(readBodyChecks(payload, dogName));
        setBodyState("ready");
      } catch {
        if (!controller.signal.aborted) {
          setBodyError("Body checks could not be loaded.");
          setBodyState("failed");
        }
      }
    }
    void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, dog?.name, bodyAttempt]);

  const records = dog ? dogAssessments(mergeOpenedAssessment(assessments, opened), dog.id) : [];
  const timeline = assessmentTimeline(records, feedback.filter((item) => records.some((record) => record.id === item.assessmentId)));
  const reviewed = records.filter((item) => item.status === "reviewed" || item.review);

  return <section className="bk-view" aria-labelledby="bk-profile-heading">
    <h3 id="bk-profile-heading"><PawPrint />Canine profile</h3>
    {!dog ? <>
      <p className="bk-empty">Choose a dog on New Assessment, or open one of that dog’s assessments. No profile is shown until a dog is selected.</p>
      <button type="button" className="bk-primary" onClick={onChooseDog}>Choose a dog</button>
    </> : <>
      <div className="bk-profile-head">
        {photo === "loading" || photo === "idle" ? <p role="status">Loading profile photo…</p> : photo === "missing" ? <p className="bk-notice">No profile photo is available for this dog.</p> : photo === "error" ? <p className="bk-error" role="alert">The profile photo could not be loaded. <button type="button" className="bk-link" onClick={() => { photoFor.current = null; setPhotoAttempt((value) => value + 1); }}>Retry</button></p> : <img src={photo} alt={`${dog.name} profile photo`} width={96} height={96} />}
        <div>
          <h4>{dog.name}</h4>
          {dog.breed ? <p>{dog.breed}</p> : <p className="bk-muted">Breed was not included for this dog.</p>}
          <p className="bk-muted">{records.length} loaded assessment{records.length === 1 ? "" : "s"} for this dog.</p>
        </div>
      </div>

      <section className="bk-result-items">
        <h4>Assessments</h4>
        {records.length ? <ul className="bk-plain-list">{records.map((item) => <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
            <span>{item.summary || item.concern || "No summary recorded"}</span>
            <small>{item.status}</small>
          </button>
        </li>)}</ul> : <p>No saved assessments for this dog are in the loaded history.</p>}
      </section>

      <section className="bk-result-items">
        <h4>Body checks</h4>
        <p className="bk-muted">Loaded from the existing staff body-check reports API and kept only when the dog name matches exactly. Gingr id is not on the dog search response.</p>
        {bodyState === "loading" && <p role="status">Loading body checks…</p>}
        {bodyState === "forbidden" && <p>Body checks are not available for this sign-in.</p>}
        {bodyState === "failed" && <p className="bk-error" role="alert">{bodyError} <button type="button" className="bk-link" onClick={() => setBodyAttempt((value) => value + 1)}>Retry</button></p>}
        {bodyState === "ready" && (checks.length ? <ul>{checks.map((item) => <li key={item.id}>
          <strong>{item.severity.replaceAll("_", " ")}</strong>
          {item.inspectedAt && <time dateTime={item.inspectedAt}> · {new Date(item.inspectedAt).toLocaleString()}</time>}
          <span> · Follow-up: {item.followUpStatus.replaceAll("_", " ")}</span>
          {item.findings.length > 0 && <span> · {item.findings.join(", ")}</span>}
          {item.notes && <p>{item.notes}</p>}
        </li>)}</ul> : <p>No body-check report matches this dog’s name.</p>)}
      </section>

      <section className="bk-result-items">
        <h4>Activities</h4>
        <p>An activity feed is not available. No authorized Brecken API returns walks, play, or other activity records.</p>
      </section>

      <section className="bk-result-items">
        <h4>Human review on file</h4>
        {reviewed.length ? <ul>{reviewed.map((item) => <li key={item.id}>
          <button type="button" className="bk-link" onClick={() => onOpen(item.id)}>{item.dogName || dog.name} · {item.status}</button>
          {item.review?.notes ? <p>{item.review.notes}</p> : <p className="bk-muted">The history list marks this reviewed. Open it to load the review note.</p>}
        </li>)}</ul> : <p>No reviewed assessment for this dog is in the loaded history.</p>}
      </section>

      <section className="bk-result-items" aria-labelledby="bk-memory-heading">
        <h4 id="bk-memory-heading">Memory timeline</h4>
        <p className="bk-muted">Built from loaded assessments, their messages, human review notes, and feedback recorded in this session. Canine memory rows (observation summary, assessment reference, incremental summary, staff note) are not included in the assessment response, so they are not shown.</p>
        {timeline.length ? <ol className="bk-timeline">{timeline.map((entry) => <li key={entry.id}>
          <article data-source={entry.source}>
            <header><strong>{timelineLabel(entry)}</strong><time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time></header>
            <p>{entry.text}</p>
          </article>
        </li>)}</ol> : <p>No timeline records are available for this dog yet. Open an assessment to include its conversation.</p>}
      </section>
    </>}
  </section>;
}
