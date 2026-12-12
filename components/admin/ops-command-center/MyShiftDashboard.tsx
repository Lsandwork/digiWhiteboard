"use client";

import { useEffect, useState } from "react";
import { Building2, CheckCircle2, Clock, UserRound } from "lucide-react";
import { BulkShiftLogComposer } from "@/components/admin/BulkShiftLogComposer";
import type { OpsCommandCenterSnapshot } from "@/lib/ops-command-center/snapshot-types";
import { myShiftShowGlobalSkeleton } from "@/lib/ops-command-center/my-shift-client";
import { myShiftShowsAdminDiagnostics, staffCarePanelMessage } from "@/lib/ops-command-center/my-shift-staff-copy";
import type { OpsWorkItem } from "@/lib/ops-command-center/adapters/staff-ops-feed";
import type { WorkItemAction } from "@/lib/ops-command-center/work-item-actions";
import { MY_SHIFT_ASSETS, myShiftPortraitForName } from "@/lib/ops-command-center/my-shift-assets";
import { tlDogPhotoCandidates } from "@/lib/tl-digi-board/animal-photos";
import type { MyShiftQuickActionId } from "@/lib/ops-command-center/my-shift-quick-actions";
import { toCrossoverBulkPayload } from "@/lib/staff/bulk-shift-log";
import type { ShiftLogType } from "@/lib/staff/front-desk-log";

function greetingBucket(now: Date) {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false }).format(now)
  );
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

function formatClock(now: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(now);
}

function formatTime(now: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit"
  }).format(now);
}

function formatPacificLoginTime(value: string | null | undefined) {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "—";
  return at.toLocaleTimeString("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit"
  });
}

function formatBusinessDateLabel(dateKey: string | null | undefined) {
  if (!dateKey) return "";
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const stamp = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric"
  }).format(stamp);
}

function relativeFrom(value: string | null | undefined) {
  if (!value) return "";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return "";
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

function defaultLogTypeForDepartment(department: string): ShiftLogType {
  switch (department) {
    case "Training":
      return "Training Note";
    case "Grooming":
      return "Grooming Note";
    case "Daycare":
      return "Daycare Note";
    case "Transportation":
      return "Transportation Note";
    default:
      return "General Shift Note";
  }
}

function activityTone(category: string) {
  const token = category.toLowerCase();
  if (token.includes("groom")) return "#00c7e8";
  if (token.includes("transport") || token.includes("taxi")) return "#00d879";
  if (token.includes("train") || token.includes("class")) return "#f59a00";
  if (token.includes("check") || token.includes("arriv")) return "#079bff";
  if (token.includes("incident") || token.includes("alert")) return "#ff263d";
  return "#6d20d8";
}

function severityClass(severity: string) {
  if (severity === "critical") return "myshift-sev--critical";
  if (severity === "high") return "myshift-sev--high";
  if (severity === "attention") return "myshift-sev--attention";
  return "myshift-sev--informational";
}

function severityMark(severity: string) {
  if (severity === "critical") return "!";
  if (severity === "high") return "2";
  return "1";
}

function careSyncFootnote(sync: { lastSyncAt: string | null; lastAttemptAt?: string | null }, source: string) {
  const lastSyncAt = sync.lastSyncAt;
  if (!lastSyncAt && !sync.lastAttemptAt) return null;
  const at = lastSyncAt ? new Date(lastSyncAt).getTime() : NaN;
  const ageMs = Number.isFinite(at) ? Date.now() - at : null;
  const stale =
    source === "stale" ||
    source === "error" ||
    (ageMs !== null && ageMs > 24 * 60 * 60 * 1000);
  const attempt =
    sync.lastAttemptAt && sync.lastAttemptAt !== lastSyncAt
      ? ` · last attempt ${relativeFrom(sync.lastAttemptAt)}`
      : "";
  if (!lastSyncAt) {
    return `Sync attempt ${relativeFrom(sync.lastAttemptAt!)}${stale ? " (stale)" : ""}`;
  }
  return `Last sync ${relativeFrom(lastSyncAt)}${stale ? " (stale)" : ""}${attempt}`;
}

function careDogPhoto(animalId: string, photoUrl: string | null) {
  const candidates = tlDogPhotoCandidates(animalId, photoUrl);
  return candidates[0] ?? null;
}

function CareDogThumb({ photo, name }: { photo: string | null; name: string }) {
  return (
    <div className="myshift-care-thumb" aria-hidden>
      {photo ? <img src={photo} alt="" /> : initials(name)}
    </div>
  );
}

function priorityRank(priority: string) {
  if (priority === "critical") return 0;
  if (priority === "high") return 1;
  if (priority === "attention") return 2;
  return 3;
}

type MyShiftAlertRow = {
  id: string;
  severity: string;
  title: string;
  summary: string | null;
  detail: string | null;
  fullText: string | null;
  occurredAt: string | null;
  hrefTab: string | null;
  dogName?: string | null;
};

function alertPriorityLabel(severity: string) {
  if (severity === "critical") return "Critical";
  if (severity === "high") return "High";
  if (severity === "attention") return "Attention";
  return "Info";
}

function alertSummaryLine(title: string, detail: string | null, dogName?: string | null) {
  const base = detail?.trim() || title;
  const withDog = dogName && !base.toLowerCase().includes(dogName.toLowerCase()) ? `${dogName}: ${base}` : base;
  if (withDog.length <= 96) return withDog;
  return `${withDog.slice(0, 93).trimEnd()}…`;
}

function activeIssuesForImportantAlerts(data: OpsCommandCenterSnapshot): MyShiftAlertRow[] {
  const mapAlert = (item: {
    id: string;
    severity: string;
    title: string;
    detail: string | null;
    hrefTab: string | null;
    dogName?: string | null;
    dueAt?: string | null;
  }): MyShiftAlertRow => {
    const fullText = [item.title, item.detail].filter(Boolean).join("\n\n");
    return {
      id: item.id,
      severity: item.severity,
      title: item.title,
      summary: alertSummaryLine(item.title, item.detail, item.dogName),
      detail: item.detail,
      fullText: fullText || null,
      occurredAt: item.dueAt ?? null,
      hrefTab: item.hrefTab || "active_issues",
      dogName: item.dogName ?? null
    };
  };

  const fromNeeds = (data.needsAttention || [])
    .filter((item) => item.kind === "active_issue")
    .map((item) =>
      mapAlert({
        id: item.id,
        severity: item.severity,
        title: item.title,
        detail: item.detail,
        hrefTab: item.hrefTab,
        dogName: item.dogName
      })
    );

  const fromWork = (data.openWork || [])
    .filter((item) => item.kind === "active_issue")
    .map((item) =>
      mapAlert({
        id: item.id,
        severity: item.priority,
        title: item.title,
        detail: item.detail,
        hrefTab: item.hrefTab || "active_issues",
        dogName: item.dogName ?? null,
        dueAt: item.dueAt
      })
    );
  const seen = new Set<string>();
  return [...fromNeeds, ...fromWork]
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .sort((a, b) => priorityRank(a.severity) - priorityRank(b.severity))
    .slice(0, 4);
}

function KpiGlyph({ name }: { name: "dogs" | "boarding" | "taxi" | "classes" | "grooming" }) {
  const src = MY_SHIFT_ASSETS.kpi[name];
  return <img src={src} alt="" width={26} height={26} className="myshift-kpi__asset-icon" />;
}

export function MyShiftDashboard({
  data,
  loading,
  refreshing,
  careSyncing,
  logBusy,
  busyItemId,
  onNavigate,
  onRefresh,
  onWorkItemAction,
  onSubmitShiftEntries,
  multiLogPublish
}: {
  data: OpsCommandCenterSnapshot;
  loading: boolean;
  refreshing?: boolean;
  careSyncing?: boolean;
  logBusy: boolean;
  busyItemId?: string | null;
  onNavigate?: (tab: string) => void;
  onRefresh: () => void;
  onWorkItemAction: (itemId: string, action: WorkItemAction, title?: string | null) => void;
  onSubmitShiftEntries: (
    entries: Parameters<typeof toCrossoverBulkPayload>[0],
    defaults: Parameters<typeof toCrossoverBulkPayload>[1],
    publish?: Parameters<typeof toCrossoverBulkPayload>[2]
  ) => Promise<void>;
  multiLogPublish?: {
    canOwnerFollowUp: boolean;
    canActiveIssue: boolean;
  };
}) {
  const [now, setNow] = useState(() => new Date(data.generatedAt || Date.now()));

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const homeDepartment = data.homeDepartment || data.departmentHandoff?.department || "Front Desk";
  const assignOptions = data.departmentHandoff?.assignOptions?.length
    ? data.departmentHandoff.assignOptions
    : [homeDepartment];
  const pulse = data.facilityPulse;
  const team = data.teamOnShift || [];
  const teamBusinessDate = data.teamOnShiftBusinessDate || "";
  const viewerFirstLogin = data.viewerShiftLogin?.firstLoginAt ?? null;
  const visibleTeam = team.slice(0, 5);
  const extraTeam = Math.max(0, team.length - 5);
  const tasks: OpsWorkItem[] = (data.myTasks || []).map((task) => ({
    id: `task:${task.id}`,
    kind: "ops_task" as const,
    title: task.title,
    detail: task.notes,
    priority: task.priority,
    statusLabel: task.status.replace(/_/g, " "),
    dueAt: task.dueAt,
    hrefTab: "my_shift",
    completable: task.status !== "completed" && task.status !== "cancelled",
    taskId: task.id
  }));
  const taskRows = (tasks.length ? tasks : data.openWork || []).slice(0, 5);
  const alerts = activeIssuesForImportantAlerts(data);
  const activity = (data.recentEvents || []).slice(0, 5);
  const lead =
    team.find((member) => /lead|manager|coordinator/i.test(`${member.role} ${member.department}`))?.name ||
    data.departmentHandoff?.previousName ||
    null;
  const tools = new Set((data.tools || []).map((tool) => tool.tab));
  const additionalServices = data.groomerView?.enabled ? data.groomerView.additionalServices : [];

  function go(tab: string) {
    onNavigate?.(tab);
  }

  const care = data.carePanels;
  const glance = care.atAGlance;
  const showSkeleton = myShiftShowGlobalSkeleton(data, loading);
  const busyRefresh = Boolean(refreshing || careSyncing);
  const adminDiagnostics = myShiftShowsAdminDiagnostics(data.roleKey);
  const careMsg = (message: string | null | undefined) => staffCarePanelMessage(message, data.roleKey);
  const quickActions = data.quickActions ?? [];
  const quickIcons: Record<MyShiftQuickActionId, string> = {
    log_care: MY_SHIFT_ASSETS.quickV2.logCare,
    body_checks: MY_SHIFT_ASSETS.quickV2.bodyChecks,
    assign_task: MY_SHIFT_ASSETS.quickV2.assignTask,
    yard_rotation: MY_SHIFT_ASSETS.quickV2.yardRotation,
    post_notice: MY_SHIFT_ASSETS.quickV2.postNotice,
    report_incident: MY_SHIFT_ASSETS.quickV2.reportIncident,
    end_of_shift: MY_SHIFT_ASSETS.quickV2.endOfShift
  };

  const kpis = [
    {
      key: "dogs",
      glyph: "dogs" as const,
      label: "Dogs Onsite",
      value: showSkeleton
        ? null
        : (glance?.dogsOnSite ?? pulse?.dogsOnSite ?? data.liveFloor?.onSite?.length ?? data.shiftSummary.dogsOnFloor),
      tone: "blue",
      tab: "ops_command_center"
    },
    {
      key: "boarding",
      glyph: "boarding" as const,
      label: "Overnight Stays",
      value: showSkeleton ? null : (pulse?.boardingStays ?? 0),
      tone: "purple",
      tab: "ops_command_center"
    },
    {
      key: "taxi",
      glyph: "taxi" as const,
      label: "Taxi Runs Active",
      value: showSkeleton ? null : (pulse?.taxiRuns ?? 0),
      tone: "green",
      tab: tools.has("route_generator") ? "route_generator" : "ops_command_center"
    },
    {
      key: "classes",
      glyph: "classes" as const,
      label: "Classes Today",
      value: showSkeleton ? null : (pulse?.classesToday ?? 0),
      tone: "orange",
      tab: tools.has("trainer_ops") ? "trainer_ops" : "ops_command_center"
    },
    {
      key: "grooming",
      glyph: "grooming" as const,
      label: "Grooming Appts",
      value: showSkeleton ? null : (pulse?.groomingAppts ?? data.liveCounts.grooming ?? 0),
      tone: "cyan",
      tab: "grooming_push"
    }
  ];

  return (
    <section className="ruffops-myshift space-y-4">
      <img className="myshift-watermark" src={MY_SHIFT_ASSETS.pawWatermark} alt="" aria-hidden />

      {data.stale && !loading ? (
        <div className="myshift-banner">Live data is delayed. Showing the last good My Shift until the database responds.</div>
      ) : null}

      <header className="myshift-header">
        <div className="myshift-header__title-row">
          <img className="myshift-user-tile" src={MY_SHIFT_ASSETS.panel.userTile} alt="" />
          <div>
            <h2>My Shift</h2>
            <p className="lede">Your shift command center — care, tasks, dogs, and team.</p>
          </div>
        </div>
        <div className="myshift-meta">
          <div className="myshift-chip">
            <img src={MY_SHIFT_ASSETS.panel.calendar} alt="" />
            <div>
              <div className="v">{formatClock(now)}</div>
              <div className="k">{formatTime(now)}</div>
            </div>
          </div>
          <div className="myshift-chip myshift-chip--shift">
            <CheckCircle2 size={18} aria-hidden />
            <div>
              <div className="v">On Shift</div>
              <div className="k">
                Good {greetingBucket(now)}, {data.greetingName}
              </div>
            </div>
          </div>
          <button type="button" className="myshift-link myshift-refresh" onClick={onRefresh} disabled={loading}>
            {busyRefresh ? "Updating…" : "Refresh"}
          </button>
        </div>
      </header>

      <div className="myshift-kpis">
        {kpis.map((kpi) => (
          <button
            key={kpi.key}
            type="button"
            className={`myshift-kpi myshift-kpi--${kpi.tone}`}
            onClick={() => go(kpi.tab)}
            aria-label={`${kpi.label}: ${kpi.value}`}
          >
            <div className="myshift-kpi__top">
              <span className="icon">
                <KpiGlyph name={kpi.glyph} />
              </span>
              <div className="value">{kpi.value === null ? "—" : kpi.value}</div>
            </div>
            <div className="label">{kpi.label}</div>
          </button>
        ))}
      </div>

      <div className="myshift-row myshift-row--3">
        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.calendar} alt="" />
              Shift Status
            </h3>
            <button type="button" className="myshift-link" onClick={() => go("ops_command_center")}>
              View Schedule →
            </button>
          </div>
          <div className="myshift-shift">
            <div className="myshift-shift__meta">
              <div className="myshift-shift__row myshift-shift__row--live">
                <span className="myshift-live-dot" aria-hidden />
                <div>
                  <strong>On Shift</strong>
                  <div>{data.greetingName}</div>
                </div>
              </div>
              <div className="myshift-shift__row">
                <Clock size={16} aria-hidden />
                <div>
                  <strong>Signed in</strong>
                  <div>
                    {viewerFirstLogin
                      ? `Today at ${formatPacificLoginTime(viewerFirstLogin)} PT`
                      : "Log in today to appear on Team on Shift"}
                  </div>
                </div>
              </div>
              <div className="myshift-shift__row">
                <Building2 size={16} aria-hidden />
                <div>
                  <strong>{data.roleLabel}</strong>
                  <div>{homeDepartment}</div>
                </div>
              </div>
              {lead ? (
                <div className="myshift-shift__row">
                  <UserRound size={16} aria-hidden />
                  <div>
                    Shift Lead
                    <div>
                      <strong>{lead}</strong>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <img className="myshift-hero" src={MY_SHIFT_ASSETS.heroDog} alt="" />
          </div>
        </section>

        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.tasks} alt="" />
              Today at a Glance
            </h3>
          </div>
          <ul className="myshift-glance">
            <li>
              <span>Check-ins</span>
              <strong>{glance.checkIns ?? "—"}</strong>
            </li>
            <li>
              <span>Check-outs</span>
              <strong>{glance.checkOuts ?? "—"}</strong>
            </li>
            <li>
              <span>Medications</span>
              <strong>{glance.medicationsDue ?? "—"}</strong>
            </li>
            <li>
              <span>Feedings</span>
              <strong title={care.feedings.message ?? undefined}>
                {glance.feedingsDue != null ? glance.feedingsDue : care.feedings.rows.length ? care.feedings.rows.length : "—"}
              </strong>
            </li>
            <li>
              <span>Body checks</span>
              <strong>
                {glance.bodyChecksSubmitted != null && glance.dogsOnSite != null
                  ? `${glance.bodyChecksSubmitted}/${glance.dogsOnSite}`
                  : (glance.bodyChecksSubmitted ?? "—")}
              </strong>
            </li>
          </ul>
          <form className="myshift-glance-tasks" onSubmit={(event) => event.preventDefault()}>
            <div className="myshift-panel__head myshift-panel__head--tight">
              <h4>Today&apos;s Tasks</h4>
              <button type="button" className="myshift-link" onClick={() => go("ops_command_center")}>
                View All →
              </button>
            </div>
            {taskRows.length ? (
              taskRows.map((task) => {
                const done = !task.completable || /completed|resolved|cancelled/i.test(task.statusLabel || "");
                const busy = busyItemId === task.id;
                return (
                  <button
                    key={task.id}
                    type="button"
                    className={`myshift-task${done ? " myshift-task--done" : ""}`}
                    aria-pressed={done}
                    disabled={busy}
                    onClick={() => {
                      if (done || !task.completable) {
                        if (task.hrefTab) go(task.hrefTab);
                        return;
                      }
                      onWorkItemAction(task.id, "resolved", task.title);
                    }}
                  >
                    <span className={`myshift-check${done ? " myshift-check--done" : ""}`} aria-hidden>
                      {done ? "✓" : ""}
                    </span>
                    <span>{busy ? "Saving…" : task.title}</span>
                  </button>
                );
              })
            ) : (
              <p className="myshift-empty">Nothing assigned to you yet.</p>
            )}
          </form>
        </section>

        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.team} alt="" />
              Team on Shift ({team.length})
            </h3>
            <button type="button" className="myshift-link" onClick={() => go("staff_directory")}>
              View Team →
            </button>
          </div>
          {teamBusinessDate ? (
            <p className="myshift-sub" style={{ marginTop: -6, marginBottom: 8 }}>
              {formatBusinessDateLabel(teamBusinessDate)} · Pacific
            </p>
          ) : null}
          {visibleTeam.length ? (
            <div className="myshift-team">
              {visibleTeam.map((member) => {
                const photo = member.avatarUrl || myShiftPortraitForName(member.name);
                return (
                  <div key={member.id} className="myshift-person">
                    <div className="myshift-avatar">
                      {photo ? <img src={photo} alt="" /> : initials(member.name)}
                      <span className="dot" aria-label="Logged in today" />
                    </div>
                    <div className="n">{member.name.split(" ")[0]}</div>
                    <div className="d">{member.role || member.department}</div>
                  </div>
                );
              })}
              {extraTeam ? (
                <button type="button" className="myshift-more" onClick={() => go("staff_directory")}>
                  +{extraTeam}
                  <span className="myshift-more__label">More</span>
                </button>
              ) : null}
            </div>
          ) : showSkeleton ? (
            <p className="myshift-empty">Loading team roster…</p>
          ) : (
            <p className="myshift-empty">No one has signed in to RuffOps yet today. The list updates as staff log in.</p>
          )}
        </section>
      </div>

      <div className="myshift-row myshift-row--care" data-testid="my-shift-care-panels">
        <section className="myshift-panel myshift-panel--care">
          <div className="myshift-panel__head">
            <h3>
              <img src="/assets/ruffops/my-shift/v2/icons/medication.png" alt="" />
              Dogs: Medications Due ({care.medications.total})
            </h3>
            <button type="button" className="myshift-link" onClick={() => go("ops_command_center")}>
              View All →
            </button>
          </div>
          {careSyncing ? (
            <p className="myshift-sub myshift-care-sync" role="status">
              Syncing medications from Gingr…
            </p>
          ) : null}
          {care.medications.message ? (
            <p
              className={`myshift-care-note${care.medications.source === "stale" ? " myshift-care-note--stale" : ""}`}
              role={care.medications.source === "stale" ? "status" : undefined}
            >
              {careMsg(care.medications.message)}
            </p>
          ) : null}
          {care.medications.rows.length ? (
            <ul className="myshift-care-list">
              {care.medications.rows.map((row) => (
                <li key={row.id}>
                  <div className="myshift-care-list__main">
                    <strong>{row.dogName}</strong>
                    <span>
                      {row.medicationName}
                      {row.dueLabel ? ` · ${row.dueLabel}` : ""}
                    </span>
                    {row.detail ? <span className="myshift-sub">{row.detail}</span> : null}
                  </div>
                  <span
                    className={`myshift-pill ${row.status === "overdue" || row.status === "due_now" ? "myshift-pill--danger" : ""}`}
                  >
                    {row.statusBadge}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="myshift-empty">
              {care.medications.source === "ok"
                ? "No medications due in the current Gingr window."
                : "Medication schedule unavailable."}
            </p>
          )}
          {adminDiagnostics && careSyncFootnote(care.medications.sync, care.medications.source) ? (
            <p className="myshift-sub myshift-care-sync">{careSyncFootnote(care.medications.sync, care.medications.source)}</p>
          ) : null}
        </section>

        <section className="myshift-panel myshift-panel--care">
          <div className="myshift-panel__head">
            <h3>
              <img src="/assets/ruffops/my-shift/v2/icons/allergy.png" alt="" />
              Dogs: Allergies &amp; Sensitivities ({care.allergies.total})
            </h3>
          </div>
          {care.allergies.message ? (
            <p className="myshift-care-note">{careMsg(care.allergies.message)}</p>
          ) : null}
          {care.allergies.rows.length ? (
            <ul className="myshift-care-list myshift-care-list--rich">
              {care.allergies.rows.map((row) => {
                const photo = careDogPhoto(row.animalId, row.photoUrl);
                return (
                  <li key={row.id}>
                    <div className="myshift-care-dog">
                      <CareDogThumb photo={photo} name={row.dogName} />
                      <div className="myshift-care-list__main">
                        <strong>
                          <a href={`/gingr?animalId=${encodeURIComponent(row.animalId)}`}>{row.dogName}</a>
                        </strong>
                        <span className="myshift-tag">{row.documentedAllergy}</span>
                        {row.dietary ? <span className="myshift-sub">Dietary: {row.dietary}</span> : null}
                        {row.careNotes ? <span className="myshift-sub">Care: {row.careNotes}</span> : null}
                        {row.category ? <span className="myshift-sub">{row.category}</span> : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : care.allergies.source === "ok" ? (
            <p className="myshift-empty">No documented allergies on file for dogs currently on site.</p>
          ) : (
            <p className="myshift-empty">Allergy data unavailable until Gingr floor sync succeeds.</p>
          )}
          {adminDiagnostics && careSyncFootnote(care.allergies.sync, care.allergies.source) ? (
            <p className="myshift-sub myshift-care-sync">{careSyncFootnote(care.allergies.sync, care.allergies.source)}</p>
          ) : null}
        </section>

        <section className="myshift-panel myshift-panel--care">
          <div className="myshift-panel__head">
            <h3>
              <img src="/assets/ruffops/my-shift/v2/icons/feeding.png" alt="" />
              Feedings Today
            </h3>
          </div>
          {care.feedings.message && !care.feedings.rows.length ? (
            <p className="myshift-care-note">{careMsg(care.feedings.message)}</p>
          ) : null}
          {care.feedings.handoff && !care.feedings.rows.length ? (
            <p className="myshift-sub" style={{ marginBottom: 8 }}>
              <a className="myshift-link" href={care.feedings.handoff.href}>
                {care.feedings.handoff.label}
              </a>
              {care.feedings.handoff.detail ? ` — ${care.feedings.handoff.detail}` : null}
            </p>
          ) : null}
          {care.feedings.rows.length ? (
            <ul className="myshift-care-list myshift-care-list--rich">
              {care.feedings.rows.map((row) => {
                const photo = careDogPhoto(row.animalId, row.photoUrl);
                return (
                  <li key={row.id}>
                    <div className="myshift-care-dog">
                      <CareDogThumb photo={photo} name={row.dogName} />
                      <div className="myshift-care-list__main">
                        <strong>
                          <a href={`/gingr?animalId=${encodeURIComponent(row.animalId)}`}>{row.dogName}</a>
                        </strong>
                        <span>{row.mealLabel}</span>
                        <span className="myshift-sub">{row.foodQtyInstructions}</span>
                        {row.statusLabel ? <span className="myshift-pill">{row.statusLabel}</span> : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : care.feedings.source === "ok" ? (
            <p className="myshift-empty">
              No feeding instructions on Gingr reservations for dogs currently on site.
            </p>
          ) : null}
          {adminDiagnostics && care.feedings.gingrCapability ? (
            <p className="myshift-sub myshift-care-sync" data-testid="my-shift-feedings-admin-capability">
              Feeding API probes (admin): scheduledMealsSupported=
              {care.feedings.gingrCapability.scheduledMealsSupported ? "true" : "false"}
              {care.feedings.gingrCapability.endpoints.map((e) => ` · ${e.name} ${e.httpStatus ?? "n/a"}`).join("")}
            </p>
          ) : null}
          {adminDiagnostics && careSyncFootnote(care.feedings.sync, care.feedings.source) ? (
            <p className="myshift-sub myshift-care-sync">{careSyncFootnote(care.feedings.sync, care.feedings.source)}</p>
          ) : null}
        </section>
      </div>

      <div className="myshift-row myshift-row--3">
        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.alerts} alt="" />
              Important Alerts
            </h3>
            <button type="button" className="myshift-link" onClick={() => go("active_issues")}>
              View All →
            </button>
          </div>
          {alerts.length ? (
            alerts.map((alert) => (
              <details key={alert.id} className="myshift-alert-details">
                <summary className="myshift-alert">
                  <span className={`myshift-sev ${severityClass(alert.severity)}`}>{severityMark(alert.severity)}</span>
                  <span className="myshift-alert__body">
                    <strong>{alert.title}</strong>
                    <span className="myshift-alert__meta">
                      {alertPriorityLabel(alert.severity)}
                      {alert.occurredAt ? ` · ${relativeFrom(alert.occurredAt)}` : ""}
                    </span>
                    {alert.summary ? <span className="myshift-sub">{alert.summary}</span> : null}
                  </span>
                </summary>
                {alert.fullText ? <p className="myshift-alert__full">{alert.fullText}</p> : null}
                {alert.hrefTab ? (
                  <button type="button" className="myshift-link myshift-alert__open" onClick={() => go(alert.hrefTab!)}>
                    Open issue →
                  </button>
                ) : null}
              </details>
            ))
          ) : showSkeleton ? (
            <p className="myshift-empty">Loading alerts…</p>
          ) : (
            <p className="myshift-empty">No active issues right now.</p>
          )}
        </section>

        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.lightning} alt="" />
              Quick Actions
            </h3>
          </div>
          {quickActions.length ? (
            <div className="myshift-actions myshift-actions--v2">
              {quickActions.map((action) => (
                <button key={action.id} type="button" className="myshift-action" onClick={() => go(action.tab)}>
                  <img src={quickIcons[action.id]} alt="" />
                  <span>{action.label}</span>
                  {action.subtitle ? <span className="myshift-action__sub">{action.subtitle}</span> : null}
                </button>
              ))}
            </div>
          ) : (
            <p className="myshift-empty">No quick actions available for your role.</p>
          )}
        </section>

        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>
              <img src={MY_SHIFT_ASSETS.panel.pulse} alt="" />
              Recent Activity
            </h3>
            <button type="button" className="myshift-link" onClick={() => go("ops_command_center")}>
              View All →
            </button>
          </div>
          {activity.length ? (
            activity.map((event) => (
              <div key={event.id} className="myshift-activity">
                <span className="myshift-dot" style={{ background: activityTone(event.category || event.eventType) }} />
                <div>
                  <div>
                    <strong>{formatTime(new Date(event.occurredAt))}</strong>
                    <span className="myshift-activity__title"> {event.title}</span>
                  </div>
                  <div className="myshift-sub">{[event.summary, event.actorName].filter(Boolean).join(" — ")}</div>
                </div>
              </div>
            ))
          ) : (
            <p className="myshift-empty">No operational events yet today.</p>
          )}
        </section>
      </div>

      {additionalServices.length ? (
        <section className="myshift-panel">
          <div className="myshift-panel__head">
            <h3>Today’s additional services</h3>
            <span className="myshift-sub">{additionalServices.length}</span>
          </div>
          <p className="myshift-sub" style={{ marginBottom: 8 }}>
            Gingr facility calendar{data.groomerView?.serviceDate ? ` · ${data.groomerView.serviceDate}` : ""}
          </p>
          <ul className="myshift-note-list">
            {additionalServices.slice(0, 8).map((service) => (
              <li key={service.id}>
                <strong>{service.serviceName}</strong>
                <div className="myshift-sub">
                  {[service.dogName, service.ownerName].filter(Boolean).join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="myshift-panel myshift-panel--shift-notes" data-testid="my-shift-entry-log">
        <div className="myshift-panel__head">
          <h3>Shift Notes &amp; Team Log</h3>
          <button type="button" className="myshift-link" onClick={() => go("crossover_communication")}>
            Team Log →
          </button>
        </div>
        <p className="myshift-sub">
          All departments · today (Pacific). Notes posted today stay here until midnight, then this list clears.
        </p>
        <BulkShiftLogComposer
          key={homeDepartment}
          title="Shift Entry Log"
          subtitle="Add a note for today’s facility handoff. Every department sees it on My Shift and Team Log until midnight Pacific."
          busy={logBusy}
          assignOptions={assignOptions}
          defaultLogType={defaultLogTypeForDepartment(homeDepartment)}
          defaultDepartment={homeDepartment}
          submitLabel="Post to Team Log"
          multiLogPublish={multiLogPublish}
          onSubmit={onSubmitShiftEntries}
        />
        {data.departmentHandoff?.shiftNotes?.length ? (
          <ul className="myshift-note-list">
            {data.departmentHandoff.shiftNotes.slice(0, 8).map((note) => (
              <li key={note.id}>
                <strong>{note.title}</strong>
                {note.detail ? <div className="myshift-sub">{note.detail}</div> : null}
                <div className="myshift-sub">
                  {note.department ? `${note.department} · ` : ""}
                  {note.submittedBy}
                  {note.createdAt ? ` · ${relativeFrom(note.createdAt)}` : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="myshift-empty">No Team Log notes posted today yet.</p>
        )}
      </section>
    </section>
  );
}
