"use client";

import { useEffect, useRef, useState } from "react";
import { PawPrint } from "lucide-react";
import type { BreckenAssessmentSummary } from "@/lib/brecken/types";
import type { BreckenDogIntelligenceProfile } from "@/lib/brecken/intelligence-contract";
import {
  assessmentTimeline,
  dogAssessments,
  mergeOpenedAssessment,
  timelineLabel,
  type RecordedFeedback
} from "./intelligence-view";

type Dog = { id: string; name: string; breed?: string | null; gingrAnimalId?: string | null };
type PhotoState = "idle" | "loading" | "missing" | "error" | string;
type IntelState = "idle" | "loading" | "ready" | "forbidden" | "failed";

function memoryTimelineEntries(profile: BreckenDogIntelligenceProfile | null) {
  if (!profile?.capabilities.gingrLinkedIdentity) return [];
  return profile.memorySummaries.map((entry) => ({
    id: `memory:${entry.id}`,
    at: entry.createdAt,
    source: "documented_outcome" as const,
    text: `[${entry.entryKind.replaceAll("_", " ")}] ${entry.content}`,
    assessmentId: ""
  }));
}

export function BreckenProfile({
  dog,
  active,
  assessments,
  opened,
  feedback,
  onOpen,
  onChooseDog,
  onProfileLoaded
}: {
  dog: Dog | null;
  active: boolean;
  assessments: BreckenAssessmentSummary[];
  opened: BreckenAssessmentSummary | null;
  feedback: RecordedFeedback[];
  onOpen: (id: string) => void;
  onChooseDog: () => void;
  onProfileLoaded?: (profile: BreckenDogIntelligenceProfile) => void;
}) {
  const [photo, setPhoto] = useState<PhotoState>("idle");
  const [intelState, setIntelState] = useState<IntelState>("idle");
  const [intelError, setIntelError] = useState("");
  const [profile, setProfile] = useState<BreckenDogIntelligenceProfile | null>(null);
  const [intelAttempt, setIntelAttempt] = useState(0);
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const photoFor = useRef<string | null>(null);
  const intelFor = useRef<string | null>(null);
  const onLoadedRef = useRef(onProfileLoaded);
  onLoadedRef.current = onProfileLoaded;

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
    if (!active || !dog?.id) return;
    const key = `${dog.id}:${intelAttempt}`;
    if (intelFor.current === key) return;
    const controller = new AbortController();
    const dogId = dog.id;
    const timer = window.setTimeout(() => {
      setIntelState("loading");
      setIntelError("");
    }, 0);
    async function load() {
      try {
        const response = await fetch(`/api/brecken/dogs/${encodeURIComponent(dogId)}/intelligence`, { signal: controller.signal, cache: "no-store" });
        const payload = await response.json().catch(() => ({})) as { profile?: BreckenDogIntelligenceProfile; error?: string };
        if (controller.signal.aborted) return;
        intelFor.current = key;
        if (response.status === 401 || response.status === 403) {
          setProfile(null);
          setIntelState("forbidden");
          return;
        }
        if (!response.ok || !payload.profile) {
          setProfile(null);
          setIntelError(payload.error || "Intelligence profile could not be loaded.");
          setIntelState("failed");
          return;
        }
        setProfile(payload.profile);
        onLoadedRef.current?.(payload.profile);
        setIntelState("ready");
      } catch {
        if (!controller.signal.aborted) {
          setIntelError("Intelligence profile could not be loaded.");
          setIntelState("failed");
        }
      }
    }
    void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, dog?.id, intelAttempt]);

  const records = dog ? dogAssessments(mergeOpenedAssessment(assessments, opened), dog.id) : [];
  const memoryEntries = memoryTimelineEntries(profile);
  const timeline = assessmentTimeline(records, feedback.filter((item) => records.some((record) => record.id === item.assessmentId)));
  const mergedTimeline = [...timeline, ...memoryEntries].sort((a, b) => a.at.localeCompare(b.at));
  const reviewed = records.filter((item) => item.status === "reviewed" || item.review);
  const linked = profile?.capabilities.gingrLinkedIdentity ?? Boolean(dog?.gingrAnimalId);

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
          {linked ? <p className="bk-muted">Gingr animal id {profile?.gingrAnimalId ?? dog.gingrAnimalId}.</p> : <p className="bk-notice">No Gingr animal id is linked. Org memory, body checks, incidents, and cross-staff history are unavailable until ops links this dog.</p>}
          <p className="bk-muted">{records.length} loaded assessment{records.length === 1 ? "" : "s"} for this ops dog record.</p>
        </div>
      </div>

      <section className="bk-result-items">
        <h4>Assessments</h4>
        {records.length ? <ul className="bk-plain-list">{records.map((item) => <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
            <span>{item.summary || item.concern || "No summary recorded"}</span>
            <small>{item.status}{item.routeTier ? ` · ${item.routeTier}` : ""}</small>
          </button>
        </li>)}</ul> : <p>No saved assessments for this dog are in the loaded history.</p>}
        {linked && profile?.priorAssessments.length ? <>
          <p className="bk-muted">Organization prior assessments (unverified AI interpretation summaries; same Gingr animal):</p>
          <ul className="bk-plain-list">{profile.priorAssessments.map((item) => <li key={item.id}>
            <button type="button" onClick={() => onOpen(item.id)}>
              <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
              <span>{item.summary || "No summary recorded"}</span>
              <small>{item.status} · {item.urgency}{item.createdByCurrentUser ? "" : " · another staff member"}</small>
            </button>
          </li>)}</ul>
        </> : null}
      </section>

      <section className="bk-result-items">
        <h4>Body checks</h4>
        {!linked ? <p>Unavailable without a linked Gingr animal id.</p> : <>
          {intelState === "loading" && <p role="status">Loading authorized body checks…</p>}
          {intelState === "forbidden" && <p>Body checks are not available for this sign-in.</p>}
          {intelState === "failed" && <p className="bk-error" role="alert">{intelError} <button type="button" className="bk-link" onClick={() => setIntelAttempt((value) => value + 1)}>Retry</button></p>}
          {intelState === "ready" && (profile?.bodyChecks.length ? <ul>{profile.bodyChecks.map((item) => <li key={item.id}>
            <strong>{item.severity.replaceAll("_", " ")}</strong>
            {item.inspectedAt && <time dateTime={item.inspectedAt}> · {new Date(item.inspectedAt).toLocaleString()}</time>}
            <span> · Follow-up: {item.followUpStatus.replaceAll("_", " ")}</span>
            {item.findings.length > 0 && <span> · {item.findings.join(", ")}</span>}
            {item.notes && <p>{item.notes}</p>}
          </li>)}</ul> : <p>No body-check reports for this Gingr animal.</p>)}
        </>}
      </section>

      <section className="bk-result-items">
        <h4>Incidents</h4>
        {!linked ? <p>Unavailable without a linked Gingr animal id.</p> : intelState === "ready" && profile && !profile.capabilities.trackIncidentsAuthorized ? (
          <p className="bk-notice">Track Incidents access is required to view Gingr-linked incidents here (same rules as the admin Track Incidents panel).</p>
        ) : intelState === "ready" ? (profile?.incidents.length ? <ul>{profile.incidents.map((item) => <li key={item.id}>
          <strong>{item.incidentType}</strong>
          {item.occurredAt && <time dateTime={item.occurredAt}> · {new Date(item.occurredAt).toLocaleString()}</time>}
          <span> · {item.status} · {item.priority}</span>
          {item.notesExcerpt && <p>{item.notesExcerpt}</p>}
        </li>)}</ul> : <p>No Gingr-linked track incidents for this animal.</p>) : null}
      </section>

      <section className="bk-result-items">
        <h4>Activities</h4>
        <p>Activity feed is not available. No authorized Brecken API returns walks, play, or yard records.</p>
      </section>

      <section className="bk-result-items">
        <h4>Training history</h4>
        <p>Training history is not available through Brecken. No authorized training API is connected.</p>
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
        <p className="bk-muted">AI vs staff vs verified labels follow the timeline source. Canine memory rows require a Gingr-linked identity.</p>
        {mergedTimeline.length ? <ol className="bk-timeline">{mergedTimeline.map((entry) => <li key={entry.id}>
          <article data-source={entry.source}>
            <header><strong>{timelineLabel(entry)}</strong>{entry.at ? <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time> : null}</header>
            <p>{entry.text}</p>
          </article>
        </li>)}</ol> : <p>No timeline records are available for this dog yet.</p>}
      </section>

      <section className="bk-result-items">
        <h4>Audio analysis</h4>
        <p>Audio analysis is not supported in this deployment.</p>
      </section>
    </>}
  </section>;
}