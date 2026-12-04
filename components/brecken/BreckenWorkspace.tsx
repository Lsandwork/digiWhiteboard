"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BriefcaseMedical, CalendarDays, Camera, ChartNoAxesColumnIncreasing, ChevronRight, ClipboardList, Clock3, Columns2, Ellipsis, FolderOpen, ImagePlus, Link2, MessageCircle, PawPrint, Play, ShieldCheck, Smartphone, Sparkles, UploadCloud, Video, X, Zap } from "lucide-react";
import { buildBreckenComparisonGroups } from "@/lib/brecken/history";
import { BRECKEN_ASSESSMENT_TYPES, BRECKEN_FOCUS_AREAS, type BreckenAssessmentType, type BreckenFocusArea } from "@/lib/brecken/assessment-input";
import { BRECKEN_MEDIA_ACCEPT, BRECKEN_MEDIA_LIMIT_LABEL, breckenMediaError } from "@/lib/brecken/media-policy";
import type { BreckenAssessmentSummary } from "@/lib/brecken/types";
import { BRECKEN_FEEDBACK_KINDS, type BreckenFeedbackKind } from "@/lib/brecken/feedback";
import { BreckenCapture } from "./BreckenCapture";
import { BreckenCommandCenter } from "./BreckenCommandCenter";
import { BreckenOverview } from "./BreckenOverview";
import { BreckenProfile } from "./BreckenProfile";
import { BreckenStatus } from "./BreckenStatus";
import { BreckenInsights, BreckenTrends } from "./BreckenTrends";
import { BRECKEN_MOBILE_MORE, BRECKEN_MOBILE_PRIMARY } from "@/lib/brecken/mobile-workspace-nav";
import { mergeOpenedAssessment, proactiveSignalText, readRecordedOrchestration, urgencyLabel, type RecordedFeedback } from "./intelligence-view";
import "./brecken.css";

type Dog = { id: string; name: string; breed?: string | null; gingrAnimalId?: string | null };
type Tab = "scan" | "history" | "compare" | "analytics" | "overview" | "profile" | "status" | "command";
type HistoryState = "loading" | "ready" | "failed";
type UploadState = { phase: "upload" | "analysis"; percent: number | null };
const TABS = [
  ["scan", "New Assessment", PawPrint], ["history", "Assessment History", Clock3],
  ["compare", "Compare", Columns2], ["analytics", "Analytics", ChartNoAxesColumnIncreasing],
  ["command", "Command Center", ShieldCheck],
] as const;
const CAPABILITIES = [
  ["photo", "Photo Analysis", "Assess condition, posture, and more", Camera, "green"],
  ["video", "Video Analysis", "Observe movement, gait, and behavior", Video, "sky"],
  ["history", "Assessment History", "View past assessments and trends", ClipboardList, "violet"],
  ["compare", "Compare Assessments", "Review recorded changes over time", Columns2, "rose"],
  ["insights", "Insights & Recommendations", "Observational guidance with human review", PawPrint, "amber"],
] as const;
const TYPE_LABELS: Record<BreckenAssessmentType, string> = {
  observational: "Observational Assessment", behavior: "Behavior Check",
  mobility: "Mobility Review", condition: "Condition Review",
};
const FOCUS_LABELS: Record<BreckenFocusArea, string> = { behavior: "Behavior", mobility: "Mobility", condition: "Condition" };
const PAGE_SIZE = 10;
const HISTORY_BATCH = 50;

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

class BreckenHttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function getData<T>(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new BreckenHttpError(body.error || "Brecken could not reach the assessment service. Try again.", response.status);
  return body;
}

export function BreckenWorkspace() {
  const input = useRef<HTMLInputElement>(null);
  const observations = useRef<HTMLTextAreaElement>(null);
  const insights = useRef<HTMLDivElement>(null);
  const work = useRef<HTMLElement>(null);
  const submission = useRef<{ id: string; file: File | null; details: string } | null>(null);
  const upload = useRef<XMLHttpRequest | null>(null);
  const historyRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const followUpRequest = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [dog, setDog] = useState<Dog | null>(null);
  const [unassigned, setUnassigned] = useState(false);
  const [concern, setConcern] = useState("");
  const [assessmentType, setAssessmentType] = useState<BreckenAssessmentType>("observational");
  const [focusAreas, setFocusAreas] = useState<BreckenFocusArea[]>([]);
  const [progress, setProgress] = useState<UploadState | null>(null);
  const [formError, setFormError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [result, setResult] = useState<BreckenAssessmentSummary | null>(null);
  const [tab, setTab] = useState<Tab>("scan");
  const [history, setHistory] = useState<BreckenAssessmentSummary[]>([]);
  const [historyState, setHistoryState] = useState<HistoryState>("loading");
  const [hasOlder, setHasOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [importing, setImporting] = useState(false);
  const photoRequest = useRef<AbortController | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [page, setPage] = useState(0);
  const [opening, setOpening] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [sending, setSending] = useState(false);
  const [comparisonKey, setComparisonKey] = useState("");
  const [capture, setCapture] = useState<"photo" | "video" | null>(null);
  const [feedback, setFeedback] = useState<RecordedFeedback[]>([]);
  const mergeFeedbackHistory = useCallback((incoming: RecordedFeedback[]) => {
    setFeedback((current) => {
      const seen = new Set(current.map((item) => item.id));
      const merged = [...current];
      for (const item of incoming) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        merged.push(item);
      }
      return merged;
    });
  }, []);
  const [visitedTabs, setVisitedTabs] = useState<Set<Tab>>(() => new Set(["scan"]));
  const [profileMounted, setProfileMounted] = useState(false);
  const [statusMounted, setStatusMounted] = useState(false);
  const [commandMounted, setCommandMounted] = useState(false);
  const [mobileEntry, setMobileEntry] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const groups = buildBreckenComparisonGroups(history);
  const filtered = history.filter((item) => [item.dogName, item.concern, item.summary].some((value) =>
    value?.toLocaleLowerCase().includes(historyFilter.trim().toLocaleLowerCase())
  ));
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const pageNumber = Math.min(page, lastPage);

  const loadHistory = useCallback(async (offset = 0) => {
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setHistoryState("loading");
    setOlderError("");
    try {
      const url = offset ? `/api/brecken/assessments?offset=${offset}&limit=${HISTORY_BATCH}` : "/api/brecken/assessments";
      const data = await getData<{ assessments: BreckenAssessmentSummary[]; hasMore?: boolean }>(url, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setHistory((current) => offset ? [...new Map([...current, ...data.assessments].map((item) => [item.id, item])).values()] : data.assessments);
        setHasOlder(data.hasMore === true);
        setHistoryState("ready");
      }
    } catch {
      if (!controller.signal.aborted) {
        setHistoryState(offset ? "ready" : "failed");
        if (offset) setOlderError("Unable to load older assessments. Try again.");
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadHistory(); }, 0);
    return () => {
      window.clearTimeout(timer);
      historyRequest.current?.abort();
      detailRequest.current?.abort();
      photoRequest.current?.abort();
      followUpRequest.current?.abort();
      const request = upload.current;
      upload.current = null;
      request?.abort();
    };
  }, [loadHistory]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const timer = window.setTimeout(() => setPreview(url), 0);
    return () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
  }, [file]);

  function selectFile(next: File) {
    setStatusNotice("");
    const error = breckenMediaError(next);
    setFormError(error ?? "");
    if (!error) {
      setPreview(null);
      setFile(next);
    }
  }

  async function importGingrPhoto() {
    if (!dog || importing || upload.current) return;
    const controller = new AbortController();
    photoRequest.current = controller;
    setImporting(true);
    setStatusNotice("");
    setFormError("");
    try {
      const response = await fetch(`/api/brecken/dogs/${encodeURIComponent(dog.id)}/photo`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || "Gingr could not provide a profile photo for this dog.");
      }
      const photo = await response.blob();
      if (controller.signal.aborted) return;
      const extension = photo.type === "image/jpeg" ? "jpg" : photo.type.split("/")[1];
      const imported = new File([photo], `gingr-profile-photo.${extension}`, { type: photo.type });
      selectFile(imported);
      setStatusNotice("Gingr profile photo attached. Review it before submitting. This photo may predate today’s observation.");
    } catch (cause) {
      if (!controller.signal.aborted) setFormError(errorMessage(cause, "Gingr could not provide a profile photo."));
    } finally {
      if (!controller.signal.aborted) setImporting(false);
      photoRequest.current = null;
    }
  }

  function openTab(next: Tab, focus = false) {
    setTab(next);
    setVisitedTabs((current) => new Set(current).add(next));
    if (next === "profile") setProfileMounted(true);
    if (next === "status") setStatusMounted(true);
    if (next === "command") setCommandMounted(true);
    if (focus) window.requestAnimationFrame(() => work.current?.focus({ preventScroll: false }));
  }

  function analyze() {
    if (upload.current || followUpRequest.current || opening || (!dog && !unassigned) || (!file && !concern.trim())) return;
    const details = JSON.stringify([dog?.id ?? null, concern.trim(), assessmentType, focusAreas]);
    if (submission.current?.file !== file || submission.current.details !== details) {
      submission.current = { id: crypto.randomUUID(), file, details };
    }
    const body = new FormData();
    body.set("submissionId", submission.current.id);
    body.set("concern", concern.trim());
    if (dog) body.set("dogExternalId", dog.id);
    body.set("assessmentType", assessmentType);
    body.set("focusAreas", JSON.stringify(focusAreas));
    if (file) body.set("media", file);
    const request = new XMLHttpRequest();
    upload.current = request;
    setFormError("");
    setStatusNotice("");
    setProgress({ phase: file ? "upload" : "analysis", percent: null });
    request.open("POST", "/api/brecken/analyze");
    request.timeout = 120_000;
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (upload.current === request && event.lengthComputable) {
        setProgress({ phase: "upload", percent: Math.min(100, Math.round(event.loaded / event.total * 100)) });
      }
    };
    request.upload.onload = () => {
      if (upload.current === request) setProgress({ phase: "analysis", percent: null });
    };
    function finish(message?: string) {
      if (upload.current !== request) return false;
      upload.current = null;
      setProgress(null);
      if (message) setFormError(message);
      return true;
    }
    request.onerror = () => finish("Connection interrupted. Retry the same assessment to check its status.");
    request.ontimeout = () => finish("The request timed out. Retry the same assessment to check its status.");
    request.onabort = () => finish("Request canceled. If the server already received it, retrying the same assessment will check its status.");
    request.onload = () => {
      if (request.status < 200 || request.status >= 300 || !request.response?.id) {
        finish(request.response?.error || "Brecken could not complete the assessment. Try again.");
        return;
      }
      if (!finish()) return;
      setResult(request.response as BreckenAssessmentSummary);
      setStatusNotice("Assessment saved.");
      setFollowUp("");
      setDetailError("");
      setPreview(null);
      setFile(null);
      setConcern("");
      submission.current = null;
      window.requestAnimationFrame(() => document.getElementById("bk-result")?.focus());
      void loadHistory();
    };
    request.send(body);
  }

  async function openAssessment(id: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setOpening(id);
    setDetailError("");
    try {
      const data = await getData<BreckenAssessmentSummary>(`/api/brecken/assessments/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResult(data);
      setFollowUp("");
      setTab("scan");
      window.requestAnimationFrame(() => document.getElementById("bk-result")?.focus());
    } catch (cause) {
      if (!controller.signal.aborted) setDetailError(errorMessage(cause, "Unable to reopen assessment."));
    } finally {
      if (!controller.signal.aborted) setOpening(null);
    }
  }

  async function sendFollowUp() {
    if (!result || !followUp.trim() || followUpRequest.current || opening) return;
    const controller = new AbortController();
    followUpRequest.current = controller;
    const id = result.id;
    setSending(true);
    setDetailError("");
    try {
      await getData(`/api/brecken/assessments/${encodeURIComponent(id)}/messages`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ content: followUp.trim() }),
      });
      if (controller.signal.aborted) return;
      setFollowUp("");
      await openAssessment(id);
    } catch (cause) {
      if (!controller.signal.aborted) setDetailError(errorMessage(cause, "Unable to send the follow-up."));
    } finally {
      followUpRequest.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  function quickAction(type: BreckenFocusArea) {
    setAssessmentType(type);
    setFocusAreas((current) => current.includes(type) ? current : [...current, type]);
    setTab("scan");
    window.requestAnimationFrame(() => observations.current?.focus());
  }

  function showInsights() {
    insights.current?.querySelector<HTMLElement>("#brecken-insights")?.focus();
  }

  const locked = Boolean(progress) || importing || sending;

  useEffect(() => {
    if (!file && !concern.trim()) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [concern, file]);
  const historyMessage = <HistoryMessage state={historyState} onRetry={() => void loadHistory()} />;
  const assessmentPanel = result ? <AssessmentResult result={result} followUp={followUp} setFollowUp={setFollowUp} sending={sending || Boolean(opening)} feedback={feedback.filter((item) => item.assessmentId === result.id)} onFeedback={setFeedback} onSend={() => void sendFollowUp()} onReviewed={(saved) => { setResult((current) => current?.id === saved.id ? saved : current); void loadHistory(); }} /> : null;

  const mobileDogLabel = dog?.name ?? result?.dogName ?? (unassigned ? "Unassigned" : null);

  return <main className="brecken-workspace">
    <header className="bk-mobile-context bk-mobile-only" aria-label="Brecken mobile header">
      <div>
        <strong>Brecken Intelligence</strong>
        <p className="bk-muted">Observational guidance with human review — not a veterinarian.</p>
      </div>
      {mobileDogLabel ? <p className="bk-mobile-context__dog"><PawPrint aria-hidden /> {mobileDogLabel}</p> : null}
      {result ? <p className="bk-mobile-context__badge" data-level={result.urgency}>{urgencyLabel(result.urgency)}</p> : null}
    </header>
    <header className="bk-hero">
      <div className="bk-hero-panel">
        <div className="bk-hero-inner">
          <h2>Brecken <em>Intelligence</em></h2>
          <p>Staff assessments, evidence, and human review for canine care. Observational guidance only. Brecken is not a veterinarian.</p>
        </div>
        <figure className="bk-hero-portrait">
          <img src="/assets/brecken/brecken-portrait.png" alt="" width={320} height={320} />
        </figure>
      </div>
      <nav aria-label="Brecken capabilities" className="bk-hero-nav bk-desktop-only">
        <button type="button" onClick={() => openTab("scan", true)}><Sparkles /><span>Analyze<small>Photo &amp; Video</small></span></button>
        <button type="button" onClick={() => openTab("scan", true)}><ClipboardList />Assess</button>
        <button type="button" onClick={() => openTab("compare", true)}><Columns2 />Compare</button>
        <button type="button" onClick={() => openTab("analytics", true)}><ChartNoAxesColumnIncreasing />Track</button>
        <button type="button" onClick={() => openTab("command", true)}><ShieldCheck />Command</button>
      </nav>
    </header>
    <div className="bk-content">
      <div className="bk-primary-grid">
        <section className="bk-card bk-workcard" ref={work} tabIndex={-1} aria-label="Brecken assessment workspace">
          <nav className="bk-mobile-nav bk-mobile-only" aria-label="Brecken mobile sections">
            <div className="bk-mobile-nav__primary">
              {BRECKEN_MOBILE_PRIMARY.map(({ id, label }) => {
                const Icon = id === "scan" ? Sparkles : id === "history" ? Clock3 : id === "profile" ? PawPrint : CalendarDays;
                return <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => openTab(id, id === "scan")}><Icon /><span>{label}</span></button>;
              })}
            </div>
            <details className="bk-mobile-more">
              <summary><Ellipsis aria-hidden /><span>More</span></summary>
              <div className="bk-mobile-more__panel" role="group" aria-label="More Brecken destinations">
                {BRECKEN_MOBILE_MORE.map(({ id, label }) => {
                  const Icon = id === "compare" ? Columns2 : id === "analytics" ? ChartNoAxesColumnIncreasing : id === "command" ? ShieldCheck : ClipboardList;
                  return <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => openTab(id, true)}><Icon /><span>{label}</span></button>;
                })}
                {CAPABILITIES.map(([action, title, , Icon]) => <button key={action} type="button" onClick={() => {
                  if (action === "insights") openTab("overview", true);
                  else if (action === "photo" || action === "video") { openTab("scan", true); setCapture(action); }
                  else openTab(action === "history" ? "history" : action === "compare" ? "compare" : "scan", true);
                }} disabled={(action === "photo" || action === "video") && locked}><Icon /><span>{title}</span></button>)}
              </div>
            </details>
          </nav>
          <nav className="bk-tabs bk-desktop-only" aria-label="Brecken workspace">
            {TABS.map(([key, title, Icon]) => <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => openTab(key)}><Icon />{title}</button>)}
          </nav>
          <nav className="bk-intel-nav bk-desktop-only" aria-label="Brecken intelligence">
            <button type="button" aria-current={tab === "overview" ? "page" : undefined} onClick={() => openTab("overview")}>Overview</button>
            <button type="button" aria-current={tab === "profile" ? "page" : undefined} onClick={() => openTab("profile")}>Dog profile</button>
            <button type="button" aria-current={tab === "status" ? "page" : undefined} onClick={() => openTab("status")}>Knowledge</button>
          </nav>
          {tab === "scan" && <>
            {result?.urgency === "emergency" && assessmentPanel}
            <form className="bk-form" onSubmit={(event) => { event.preventDefault(); analyze(); }}>
              <fieldset disabled={locked} className="bk-fields">
                <legend className="sr-only">New assessment details</legend>
                <div className="bk-entry">
                  <div className={`bk-drop-zone ${dragging ? "is-dragging" : ""}`}
                    onDragEnter={(event) => { event.preventDefault(); if (event.dataTransfer.types.includes("Files")) { dragDepth.current += 1; setDragging(true); } }}
                    onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = locked ? "none" : "copy"; }}
                    onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
                    onDrop={(event) => {
                      event.preventDefault();
                      dragDepth.current = 0;
                      setDragging(false);
                      if (locked) return;
                      if (event.dataTransfer.files.length !== 1) setFormError("Choose one photo or video per assessment.");
                      else selectFile(event.dataTransfer.files[0]);
                    }}>
                    {file ? <>
                      <div className="bk-local-preview">
                        {preview && (file.type.startsWith("video/") ? <video src={preview} controls playsInline aria-label="Selected video preview" /> : <img src={preview} alt="Selected photo preview" />)}
                        <p>{file.name}</p>
                      </div>
                      <button type="button" className="bk-remove" aria-label="Remove media" onClick={() => { setFile(null); setPreview(null); setFormError(""); }}><X /></button>
                    </> : <button type="button" className="bk-drop" onClick={() => input.current?.click()}>
                      <div className="bk-upload-art" aria-hidden><img src="/assets/brecken/upload-brecken.webp" alt="" /><span><img src="/assets/brecken/brecken-original.jpg" alt="" /><Play /></span></div>
                      <span className="bk-drop-text"><UploadCloud /><strong><span className="bk-drop-desktop">Drop a photo or video here<br />or click to upload</span><span className="bk-drop-mobile">Tap to upload photo or video</span></strong><small>{BRECKEN_MEDIA_LIMIT_LABEL}</small></span>
                    </button>}
                    <input ref={input} hidden type="file" accept={BRECKEN_MEDIA_ACCEPT} aria-label="Assessment media file" onChange={(event) => {
                      const next = event.target.files?.[0];
                      if (next) selectFile(next);
                      event.target.value = "";
                    }} />
                  </div>
                  <div className="bk-media-actions">
                    <button type="button" onClick={() => setCapture("photo")}><Camera />Take Photo</button>
                    <button type="button" onClick={() => setCapture("video")}><Video />Record Video</button>
                    <button type="button" onClick={() => input.current?.click()}><FolderOpen />Choose File</button>
                    <button type="button" aria-expanded={mobileEntry} aria-controls="bk-mobile-upload" onClick={() => setMobileEntry((shown) => !shown)}><Smartphone />Upload from Mobile</button>
                    <button type="button" onClick={() => dog ? void importGingrPhoto() : setStatusNotice("Choose a dog to attach its Gingr profile photo.")}><Link2 />From Gingr</button>
                  </div>
                  <p className="bk-muted" id="bk-audio-support">Audio files are not accepted. The media policy allows a photo or a short video.</p>
                </div>
                <div className="bk-form-row">
                  <DogPicker selected={dog} onSelect={setDog} unassigned={unassigned} onUnassigned={setUnassigned} />
                  <label className="bk-field">Assessment Type<select id="bk-assessment-type" value={assessmentType} onChange={(event) => setAssessmentType(event.target.value as BreckenAssessmentType)}>
                    {BRECKEN_ASSESSMENT_TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
                  </select></label>
                  <div className="bk-field"><span>Focus Areas <small>(optional)</small></span>
                    <div className="bk-focus">
                      {focusAreas.map((area) => <button key={area} type="button" aria-label={`Remove ${FOCUS_LABELS[area]} focus`} onClick={() => setFocusAreas((current) => current.filter((value) => value !== area))}>{FOCUS_LABELS[area]} <X /></button>)}
                      <select aria-label="Add focus area" value="" onChange={(event) => {
                        const area = BRECKEN_FOCUS_AREAS.find((value) => value === event.target.value);
                        if (area) setFocusAreas((current) => [...current, area]);
                      }}>
                        <option value="">{focusAreas.length ? "Add" : "Select focus areas…"}</option>
                        {BRECKEN_FOCUS_AREAS.filter((area) => !focusAreas.includes(area)).map((area) => <option key={area} value={area}>{FOCUS_LABELS[area]}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
                <label className="bk-observation bk-field">Tell Brecken what’s going on, what you’ve observed, or what you’d like to understand…
                  <span><textarea ref={observations} maxLength={2000} value={concern} aria-describedby="bk-observation-count" placeholder="e.g., Less active after play today, or showing a new behavior…" onChange={(event) => setConcern(event.target.value)} />
                    <small id="bk-observation-count">{concern.length.toLocaleString()} / 2,000</small></span>
                </label>
                <button className="bk-primary" type="submit" disabled={(!dog && !unassigned) || (!file && !concern.trim())}><Sparkles />Analyze with Brecken</button>
              </fieldset>
              {mobileEntry && <MobileUploadLink />}
              {importing && <p className="bk-notice" role="status">Retrieving the selected dog’s profile photo from Gingr…</p>}
              {progress && <div className="bk-progress"><div role="status">
                {progress.phase === "upload" ? <><span>Uploading media{progress.percent !== null ? ` · ${progress.percent}%` : "…"}</span>
                  <progress max={100} value={progress.percent ?? undefined} aria-label="Media upload progress" /></> : <span>Brecken is analyzing the assessment…</span>}
              </div><button type="button" onClick={() => upload.current?.abort()}>Cancel request</button></div>}
              {formError && <p role="alert" className="bk-error">{formError}</p>}
              {statusNotice && <p role="status" className="bk-notice">{statusNotice}</p>}
            </form>
            {capture && <BreckenCapture mode={capture} onClose={() => setCapture(null)} onFile={(captured) => { selectFile(captured); setCapture(null); }} />}
            {result && result.urgency !== "emergency" && assessmentPanel}
          </>}
          {visitedTabs.has("overview") && <div hidden={tab !== "overview"}><BreckenOverview assessments={history} state={historyState} partial={hasOlder} onOpen={(id) => void openAssessment(id)} onRetry={() => void loadHistory()} onLoadOlder={() => void loadHistory(history.length)} /></div>}
          {profileMounted && <div hidden={tab !== "profile"}><BreckenProfile active={tab === "profile"} dog={dog ?? (result?.dogExternalId ? { id: result.dogExternalId, name: result.dogName || "Associated dog" } : null)} assessments={mergeOpenedAssessment(history, result)} opened={result} feedback={feedback} onOpen={(id) => void openAssessment(id)} onChooseDog={() => openTab("scan", true)} onProfileLoaded={(profile) => mergeFeedbackHistory(profile.feedbackHistory.map((item) => ({
            id: item.id,
            assessmentId: item.assessmentId,
            kind: item.kind,
            notes: item.notes,
            verified: item.verified,
            createdAt: item.createdAt
          })))} /></div>}
          {statusMounted && <div hidden={tab !== "status"}><BreckenStatus /></div>}
          {visitedTabs.has("history") && <section className="bk-view" hidden={tab !== "history"}>
            <h3>Assessment History</h3>{historyMessage}
            <label className="bk-field">Filter saved assessments<input value={historyFilter} onChange={(event) => { setHistoryFilter(event.target.value); setPage(0); }} placeholder="Search by dog or observation" /></label>
            {historyState === "ready" && !filtered.length && <p className="bk-empty">{historyFilter ? "No saved assessments match this search." : "No saved assessments yet."}</p>}
            <AssessmentList items={filtered.slice(pageNumber * PAGE_SIZE, (pageNumber + 1) * PAGE_SIZE)} opening={opening ?? (sending ? "pending" : null)} onOpen={(id) => void openAssessment(id)} />
            {hasOlder && <button type="button" disabled={historyState === "loading"} className="bk-link" onClick={() => void loadHistory(history.length)}>Load older assessments</button>}
            {olderError && <p role="alert" className="bk-error">{olderError}</p>}
            {lastPage > 0 && <nav className="bk-pagination" aria-label="Assessment history pages">
              <button type="button" disabled={pageNumber === 0} onClick={() => setPage(pageNumber - 1)}>Previous</button>
              <span>Page {pageNumber + 1} of {lastPage + 1}</span>
              <button type="button" disabled={pageNumber === lastPage} onClick={() => setPage(pageNumber + 1)}>Next</button>
            </nav>}
          </section>}
          {visitedTabs.has("compare") && <section className="bk-view" hidden={tab !== "compare"}>{historyMessage}{historyState === "ready" && <ComparisonPanel groups={groups} selectedKey={comparisonKey} onSelect={setComparisonKey} />}{hasOlder && <button type="button" disabled={historyState === "loading"} className="bk-link" onClick={() => void loadHistory(history.length)}>Load older assessments</button>}{olderError && <p role="alert" className="bk-error">{olderError}</p>}</section>}
          {visitedTabs.has("analytics") && <div className="bk-view" hidden={tab !== "analytics"}>{historyMessage}<BreckenTrends assessments={history} pending={historyState === "loading"} unavailable={historyState === "failed"} partial={hasOlder} />{hasOlder && <button type="button" disabled={historyState === "loading"} className="bk-link" onClick={() => void loadHistory(history.length)}>Load older assessments</button>}{olderError && <p role="alert" className="bk-error">{olderError}</p>}</div>}
          {commandMounted && <div hidden={tab !== "command"}><BreckenCommandCenter /></div>}
          {detailError && <p className="bk-error" role="alert">{detailError}</p>}
        </section>

        <aside className="bk-rail bk-desktop-only" aria-label="Brecken shortcuts">
          <section className="bk-card bk-capabilities">
            <h3><Sparkles />Brecken’s Capabilities</h3>
            {CAPABILITIES.map(([action, title, description, Icon, color]) =>
              <button type="button" key={action} disabled={(action === "photo" || action === "video") && locked} onClick={() => {
                if (action === "insights") showInsights();
                else if (action === "photo" || action === "video") { openTab("scan"); setCapture(action); }
                else openTab(action, true);
              }}><span className="bk-cap-icon" data-tone={color}><Icon /></span><span><strong>{title}</strong><small>{description}</small></span><ChevronRight /></button>
            )}
          </section>
          <section className="bk-card bk-quick">
            <h3><Zap />AI Quick Actions</h3>
            <div>
              <button type="button" disabled={locked} onClick={() => quickAction("behavior")}><PawPrint />Behavior Check</button>
              <button type="button" disabled={locked} onClick={() => quickAction("mobility")}><ChartNoAxesColumnIncreasing />Mobility Review</button>
              <button type="button" disabled={locked} onClick={() => quickAction("condition")}><BriefcaseMedical />Condition Review</button>
              <button type="button" onClick={() => openTab("overview", true)}><CalendarDays />Follow-up</button>
            </div>
          </section>
        </aside>
      </div>

      <div className="bk-bottom bk-desktop-only" ref={insights}>
        <section className="bk-card bk-recent">
          <div className="bk-card-heading"><h3><Clock3 />Recent Assessments</h3><button className="bk-link" type="button" onClick={() => openTab("history", true)}>View All <ArrowRight /></button></div>
          {historyMessage}
          {historyState === "ready" && !history.length && <p className="bk-empty">Saved assessments will appear here.</p>}
          <AssessmentList items={history.slice(0, 3)} opening={opening ?? (sending ? "pending" : null)} onOpen={(id) => void openAssessment(id)} />
        </section>
        <BreckenTrends assessments={history} pending={historyState === "loading"} unavailable={historyState === "failed"} partial={hasOlder} />
        <BreckenInsights assessments={history} state={historyState} openAssessment={(id) => void openAssessment(id)} />
      </div>
      <p className="bk-safety">Brecken provides observational guidance with human review. If a dog may need emergency care, contact a veterinarian promptly.</p>
    </div>
  </main>;
}

function MobileUploadLink() {
  const path = "/admin?board=staff&tab=brecken";
  const [qr, setQr] = useState("");
  useEffect(() => {
    let active = true;
    const pageAddress = new URL(path, window.location.origin).href;
    async function createQr() {
      try {
        const { default: encoder } = await import("qrcode");
        const svg = await encoder.toString(pageAddress, { type: "svg", margin: 3, width: 102 });
        if (active) setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      } catch {
        // The regular signed-in page link remains available when QR rendering fails.
      }
    }
    void createQr();
    return () => { active = false; };
  }, []);
  return <div className="bk-notice bk-mobile-upload" id="bk-mobile-upload">
    {qr && <img src={qr} alt="QR code for the signed-in Brecken AI workspace" width={102} height={102} />}
    <div><p>{qr ? "Scan the code with your phone, then sign in to capture or choose media." : "Open Brecken AI on your phone and sign in to capture or choose media."} The draft on this device stays here.</p>
      <a className="bk-link" href={path}>Open Brecken AI</a>
    </div>
  </div>;
}

function DogPicker({ selected, onSelect, unassigned, onUnassigned }: {
  selected: Dog | null; onSelect: (dog: Dog | null) => void;
  unassigned: boolean; onUnassigned: (value: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Dog[]>([]);
  const [lookup, setLookup] = useState<"idle" | "loading" | "ready" | "failed" | "forbidden">("idle");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (selected || unassigned || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLookup("loading");
      try {
        const data = await getData<{ dogs: Dog[] }>(`/api/brecken/dogs?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResults(data.dogs);
        setLookup("ready");
      } catch (cause) {
        if (!controller.signal.aborted) setLookup(cause instanceof BreckenHttpError && cause.status === 403 ? "forbidden" : "failed");
      }
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, retry, selected, unassigned]);

  return <div className="bk-field bk-dog">
    {selected || unassigned ? <span>Dog Name</span> : <label htmlFor="bk-dog-name">Dog Name <span className="bk-required" aria-hidden>*</span></label>}
    {unassigned ? <div className="bk-selected-dog"><PawPrint /><strong>Unassigned</strong><button type="button" aria-label="Search for a dog again" onClick={() => { onUnassigned(false); setLookup("idle"); setQuery(""); }}><X /></button></div> : selected ? <div className="bk-selected-dog"><PawPrint /><strong>{selected.name}</strong><button type="button" onClick={() => { setQuery(""); setResults([]); setLookup("idle"); onSelect(null); }} aria-label="Change selected dog"><X /></button></div>
      : <><input id="bk-dog-name" type="search" autoComplete="off" maxLength={80} value={query} aria-required="true" placeholder="Search for a dog…" onChange={(event) => {
        setQuery(event.target.value);
        setResults([]);
        setLookup(event.target.value.trim().length >= 2 ? "loading" : "idle");
      }} />
      {lookup !== "idle" && <div className="bk-dog-results">
        {lookup === "loading" && <p role="status">Searching dogs…</p>}
        {lookup === "failed" && <p role="alert">Unable to search dogs. <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
        {lookup === "forbidden" && <p role="status">Your role cannot look up dog records. <button className="bk-link" type="button" onClick={() => onUnassigned(true)}>Continue unassigned</button></p>}
        {lookup === "ready" && (results.length ? <>
          <p className="sr-only" role="status">{results.length} matching dog records</p>
          <ul aria-label="Authorized dog results">{results.map((item) => <li key={item.id}><button type="button" onClick={() => {
            onSelect(item);
            window.requestAnimationFrame(() => document.getElementById("bk-assessment-type")?.focus());
          }}>{item.name}{item.breed ? <small>{item.breed}</small> : null}</button></li>)}</ul>
        </> : <p role="status">No accessible dogs match this name.</p>)}
      </div>}</>}
  </div>;
}

function HistoryMessage({ state, onRetry }: { state: HistoryState; onRetry: () => void }) {
  if (state === "loading") return <p className="bk-empty" role="status">Loading saved assessments…</p>;
  if (state === "failed") return <p className="bk-error" role="alert">Unable to load saved assessments. <button type="button" className="bk-link" onClick={onRetry}>Retry</button></p>;
  return null;
}

function AssessmentList({ items, opening, onOpen }: { items: BreckenAssessmentSummary[]; opening: string | null; onOpen: (id: string) => void }) {
  return <ul className="bk-assessment-list">{items.map((item) => <li key={item.id}>
    <button className="bk-assessment-row" type="button" onClick={() => onOpen(item.id)} disabled={Boolean(opening)}>
      <span className="bk-assessment-icon"><PawPrint /></span>
      <span><strong>{item.dogName || "Unassigned dog"}</strong><small>{item.summary || item.concern || "Media-only assessment"}</small><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString()}</time></span>
      <span className="bk-record-status" data-state={item.status} data-level={item.urgency}>{opening === item.id ? "Opening…" : urgencyLabel(item.urgency)}</span>
    </button>
    <details className="bk-row-menu"><summary aria-label={`Actions for ${item.dogName || "unassigned dog"} assessment`}><Ellipsis /></summary><button type="button" disabled={Boolean(opening)} onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onOpen(item.id); }}>Open assessment</button></details>
  </li>)}</ul>;
}

function ResultItems({ title, items, hint }: { title: string; items: string[]; hint?: string }) {
  return <section className="bk-result-items"><h4>{title}</h4>{hint ? <p className="bk-muted bk-label-chip">{hint}</p> : null}{items.length ? <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>None recorded.</p>}</section>;
}

function AssessmentResult({ result, followUp, setFollowUp, sending, feedback, onFeedback, onSend, onReviewed }: {
  result: BreckenAssessmentSummary; followUp: string; setFollowUp: (value: string) => void; sending: boolean;
  feedback: RecordedFeedback[]; onFeedback: (update: (current: RecordedFeedback[]) => RecordedFeedback[]) => void;
  onSend: () => void; onReviewed: (saved: BreckenAssessmentSummary) => void;
}) {
  const media = result.media ?? [];
  const emergency = result.urgency === "emergency";
  const urgent = result.urgency === "urgent";
  const recorded = readRecordedOrchestration(result.orchestration);
  const showServiceRecord = Boolean(result.routeTier || recorded);
  const followAnchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const apply = () => {
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      followAnchor.current?.style.setProperty("--bk-keyboard-offset", `${offset}px`);
    };
    viewport.addEventListener("resize", apply);
    viewport.addEventListener("scroll", apply);
    apply();
    return () => {
      viewport.removeEventListener("resize", apply);
      viewport.removeEventListener("scroll", apply);
    };
  }, []);
  return <section className="bk-view bk-result" id="bk-result" tabIndex={-1} aria-labelledby="bk-result-heading">
    {emergency && <div className="bk-emergency" role="alert">
      <strong>Emergency. Contact a veterinarian now.</strong>
      <p>This assessment is marked emergency. Brecken is not a licensed veterinarian and does not open an incident. Do not leave this for later.</p>
      {result.actions.length > 0 && <ul>{result.actions.map((item) => <li key={item}>{item}</li>)}</ul>}
    </div>}
    {urgent && <div className="bk-urgent" role="status">
      <strong>Urgent review.</strong>
      <p>This needs a person soon. It is not the same as an emergency, and Brecken is not a veterinarian.</p>
    </div>}
    <h3 id="bk-result-heading"><MessageCircle />Brecken’s Assessment</h3>
    <p className="bk-context">Context: {result.dogName || "Unassigned dog"} · saved <time dateTime={result.createdAt}>{new Date(result.createdAt).toLocaleString()}</time> · {result.analysisMode} · {result.status}. A follow-up stays on this assessment. You do not upload the media again.</p>
    <p className="bk-urgency" data-level={result.urgency}>{urgencyLabel(result.urgency)}</p>
    {showServiceRecord && <section className="bk-result-items" aria-label="Recorded service data">
      <h4>Recorded service data</h4>
      <p className="bk-muted">This is what the assessment service stored. It is not a diagnosis and it is not a confidence score.</p>
      {result.routeTier && <p>Route tier: <strong>{result.routeTier}</strong></p>}
      {recorded?.routeReason && <p>Routing reason: {recorded.routeReason}</p>}
      {recorded && recorded.contextUsed.length > 0 && <p>Authorized context this run used: {recorded.contextUsed.join(", ")}.</p>}
      {recorded?.memoryAppended === true && <p>Canine memory was updated for this assessment.</p>}
      {recorded?.memoryAppended === false && <p>Canine memory was not updated for this assessment.</p>}
      {recorded?.cancelled && <p>Analysis did not complete.</p>}
    </section>}
    <p>{result.summary || "No analysis summary is available for this assessment."}</p>
    <p className="bk-muted">The summary and observations are the assessment’s interpretation of what was submitted. They are not a diagnosis, and no confidence percentage is shown because the API does not return one.</p>
    {media.length ? media.map((item) => item.signedUrl ? (item.mimeType.startsWith("video/")
      ? <video key={item.id} src={item.signedUrl} controls playsInline aria-label="Saved assessment video" />
      : <img key={item.id} src={item.signedUrl} alt={`${result.dogName || "Dog"} assessment photo`} />)
      : <p key={item.id} className="bk-notice"><ImagePlus /> Private media is temporarily unavailable. Reopen the assessment to request a fresh preview.</p>) : null}
    <section className="bk-result-items"><h4>What staff reported</h4><p className="bk-muted bk-label-chip">Staff-reported context stored on this assessment.</p><p>{result.concern.trim() || "No written observation was saved with this assessment."}</p></section>
    <ResultItems title="Recorded observations" hint="AI interpretation (unverified)" items={result.observations} />
    <ResultItems title="Limits and unknowns" hint="Explicit limitations — not confirmed findings" items={result.limitations} />
    <ResultItems title="Recommended next steps" hint="Guidance for staff review, not a prescription" items={result.actions} />
    {recorded && recorded.proactive.length > 0 && <section className="bk-result-items"><h4>Recorded proactive signals</h4><ul>{recorded.proactive.map((item) => <li key={`${item.kind}:${item.message}`}>{proactiveSignalText(item)}</li>)}</ul></section>}
    <p className="bk-safety">Brecken provides observational guidance for staff review. If a dog may need emergency care, contact a veterinarian promptly.</p>
    {result.messages?.length > 0 && <section className="bk-conversation" aria-label="Conversation on this assessment"><h4>Conversation</h4>{result.messages.map((message) => <article key={message.id} data-author={message.authorType}><strong>{message.authorType === "brecken" ? "Brecken" : message.authorType === "reviewer" ? "Reviewer" : "You"}</strong><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time><p>{message.content}</p></article>)}</section>}
    <AssessmentReview key={result.id} result={result} onReviewed={onReviewed} />
    <AssessmentFeedback assessmentId={result.id} recorded={feedback} onFeedback={onFeedback} />
    <div className="bk-follow-anchor" ref={followAnchor}>
      <form className="bk-follow" onSubmit={(event) => { event.preventDefault(); onSend(); }}>
        {result.followUp && <p>{result.followUp}</p>}
        <label className="bk-field">Follow-up question<textarea value={followUp} maxLength={2000} disabled={sending} onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", behavior: "smooth" })} onChange={(event) => setFollowUp(event.target.value)} /></label>
        <button className="bk-primary" type="submit" disabled={sending || !followUp.trim()}>{sending ? "Sending…" : "Ask Brecken"}</button>
      </form>
    </div>
  </section>;
}

function AssessmentReview({ result, onReviewed }: { result: BreckenAssessmentSummary; onReviewed: (saved: BreckenAssessmentSummary) => void }) {
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function save() {
    if (!notes.trim() || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const updated = await getData<BreckenAssessmentSummary>(`/api/brecken/assessments/${encodeURIComponent(result.id)}/review`, {
        method: "POST", signal: controller.signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({ notes: notes.trim() }),
      });
      if (!controller.signal.aborted) onReviewed(updated);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause, "Unable to save human review."));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  if (result.review) return <section className="bk-result-items">
    <h4>Human review</h4>
    <p className="bk-muted">These notes are the recorded review. They are not a veterinary diagnosis.</p>
    <time dateTime={result.review.reviewedAt}>{new Date(result.review.reviewedAt).toLocaleString()}</time>
    <p>{result.review.notes}</p>
  </section>;
  if (!result.canReview) return <p className="bk-muted">Human review is available when this sign-in is allowed to review a completed assessment. This assessment is not open for review.</p>;
  return <form className="bk-follow bk-result-items" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <h4>Record human review</h4>
    <p className="bk-muted">Review notes are how an authorized reviewer confirms what they checked, corrects the record, or writes the outcome. Saving does not diagnose the dog.</p>
    <label className="bk-field">Human review notes<textarea value={notes} maxLength={2000} disabled={pending} onChange={(event) => setNotes(event.target.value)} /></label>
    <button type="submit" className="bk-primary" disabled={pending || !notes.trim()}>{pending ? "Saving review…" : "Save human review"}</button>
    {error && <p className="bk-error" role="alert">{error}</p>}
  </form>;
}

const FEEDBACK_LABELS: Record<BreckenFeedbackKind, string> = {
  helpful: "Helpful",
  inaccurate: "Correct a finding",
  missed_emergency: "Emergency was missed",
  clinical_concern: "Clinical concern",
  other: "Other note"
};

function AssessmentFeedback({ assessmentId, recorded, onFeedback }: {
  assessmentId: string;
  recorded: RecordedFeedback[];
  onFeedback: (update: (current: RecordedFeedback[]) => RecordedFeedback[]) => void;
}) {
  const [kind, setKind] = useState<BreckenFeedbackKind>("helpful");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [verifying, setVerifying] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function verifyError(cause: unknown) {
    if (cause instanceof BreckenHttpError && cause.status === 403) {
      const text = cause.message.toLowerCase();
      if (text.includes("second staff") || text.includes("own")) return "You cannot verify your own feedback.";
      return "Your role cannot verify feedback.";
    }
    return errorMessage(cause, "Unable to verify feedback.");
  }

  async function save() {
    if (request.current || verifying) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const saved = await getData<{ id?: string; feedback_kind?: string; verified?: boolean; created_at?: string }>(`/api/brecken/assessments/${encodeURIComponent(assessmentId)}/feedback`, {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, notes: notes.trim() })
      });
      if (controller.signal.aborted) return;
      const verified = saved.verified === true;
      if (saved.id) {
        onFeedback((current) => [...current, {
          id: saved.id as string,
          assessmentId,
          kind: saved.feedback_kind || kind,
          notes: notes.trim(),
          createdAt: saved.created_at || new Date().toISOString(),
          verified
        }]);
      }
      setNotes("");
      setNotice(verified ? "Feedback recorded and the API marked it verified." : saved.id ? "Feedback recorded. It is not verified." : "Feedback recorded. The response did not include an id, so verification cannot be requested.");
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause, "Unable to record feedback."));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function verify(id: string) {
    if (verifying || request.current) return;
    setVerifying(id);
    setError("");
    setNotice("");
    try {
      const saved = await getData<{ id?: string; verified?: boolean }>(`/api/brecken/feedback/${encodeURIComponent(id)}/verify`, { method: "POST" });
      if (saved.verified !== true) {
        setError("The verify response did not mark this feedback verified.");
        return;
      }
      onFeedback((current) => current.map((item) => item.id === id ? { ...item, verified: true } : item));
      setNotice("Feedback verified.");
    } catch (cause) {
      setError(verifyError(cause));
    } finally {
      setVerifying(null);
    }
  }

  return <form className="bk-follow bk-result-items" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <h4>Assessment feedback</h4>
    <p className="bk-muted">Record one of the feedback kinds the API accepts. Verify is a second-staff action. A refusal stays unverified.</p>
    <label className="bk-field">Feedback kind<select value={kind} disabled={pending || Boolean(verifying)} onChange={(event) => setKind(event.target.value as BreckenFeedbackKind)}>
      {BRECKEN_FEEDBACK_KINDS.map((value) => <option key={value} value={value}>{FEEDBACK_LABELS[value]}</option>)}
    </select></label>
    <label className="bk-field">Feedback note<textarea value={notes} maxLength={2000} disabled={pending} onChange={(event) => setNotes(event.target.value)} /></label>
    <button type="submit" className="bk-primary" disabled={pending || Boolean(verifying)}>{pending ? "Recording feedback…" : "Record feedback"}</button>
    {notice && <p role="status" className="bk-notice">{notice}</p>}
    {error && <p className="bk-error" role="alert">{error}</p>}
    {recorded.length > 0 && <ul>{recorded.map((item) => <li key={item.id}>
      {FEEDBACK_LABELS[item.kind as BreckenFeedbackKind] || item.kind} · {item.verified ? "verified finding" : "recorded, not verified"}{item.notes ? ` · ${item.notes}` : ""}
      {!item.verified && <button type="button" disabled={Boolean(verifying)} onClick={() => void verify(item.id)}>{verifying === item.id ? "Verifying…" : "Verify feedback"}</button>}
    </li>)}</ul>}
  </form>;
}

function ComparisonPanel({ groups, selectedKey, onSelect }: {
  groups: ReturnType<typeof buildBreckenComparisonGroups>; selectedKey: string; onSelect: (key: string) => void;
}) {
  const group = groups.find((item) => item.key === selectedKey) ?? groups[0];
  const [pair, setPair] = useState<{ key: string; first: string; second: string } | null>(null);
  if (!group) return <><h3>Compare Assessments</h3><p className="bk-empty">Save at least two completed assessments for the same dog to compare recorded observations.</p></>;
  const earlier = (pair?.key === group.key && group.assessments.find((item) => item.id === pair.first)) || group.assessments[0];
  const latest = (pair?.key === group.key && group.assessments.find((item) => item.id === pair.second)) || group.assessments[group.assessments.length - 1];
  return <>
    <h3>Compare Assessments</h3><p className="bk-muted">Read recorded findings side by side. These records cannot establish a diagnosis or improvement.</p>
    <div className="bk-form-row">
      <label className="bk-field">Dog<select value={group.key} onChange={(event) => { onSelect(event.target.value); setPair(null); }}>{groups.map((item) => <option key={item.key} value={item.key}>{item.label} · {item.assessments.length}</option>)}</select></label>
      <label className="bk-field">First assessment<select value={earlier.id} onChange={(event) => setPair({ key: group.key, first: event.target.value, second: latest.id })}>
        {group.assessments.map((item) => <option key={item.id} value={item.id} disabled={item.id === latest.id}>{new Date(item.createdAt).toLocaleString()}</option>)}</select></label>
      <label className="bk-field">Second assessment<select value={latest.id} onChange={(event) => setPair({ key: group.key, first: earlier.id, second: event.target.value })}>
        {group.assessments.map((item) => <option key={item.id} value={item.id} disabled={item.id === earlier.id}>{new Date(item.createdAt).toLocaleString()}</option>)}</select></label>
    </div>
    <div className="bk-comparison">{[earlier, latest].map((item) => <article key={item.id}>
      <h4>{item.summary || "No summary recorded"}</h4>
      <time dateTime={item.createdAt}>Saved {new Date(item.createdAt).toLocaleString()}</time>
      <p className="bk-muted">{urgencyLabel(item.urgency)} · {item.analysisMode}</p>
      {(item.media ?? []).length ? item.media.map((media) => <figure key={media.id} className="bk-compare-media">
        {media.signedUrl ? (media.mimeType.startsWith("video/")
          ? <video src={media.signedUrl} controls playsInline aria-label={`Saved video from ${new Date(item.createdAt).toLocaleString()}`} />
          : <img src={media.signedUrl} alt={`Saved photo from ${new Date(item.createdAt).toLocaleString()}`} />)
          : <figcaption>Private media preview is unavailable. Open the assessment to request a fresh link.</figcaption>}
        {media.originalFilename && <figcaption>{media.originalFilename}</figcaption>}
      </figure>) : <p className="bk-muted">No media was saved with this assessment.</p>}
      <ResultItems title="Recorded observations" items={item.observations} /><ResultItems title="Not determined" items={item.limitations} /><ResultItems title="Recommended next steps" items={item.actions} />
    </article>)}</div>
  </>;
}
