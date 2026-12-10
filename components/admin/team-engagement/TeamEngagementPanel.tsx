"use client";

import "@/app/styles/team-engagement.css";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAdminJson } from "@/lib/http/fetch-admin-json";
import { humanizeUnknownError } from "@/lib/safe-url";
import {
  EmployeeVoiceAdminBody,
  FunZoneAdminBody,
  PackGoalsAdminBody,
  PackIdeasAdminBody,
  PackMilestonesAdminBody,
  PackOverviewBody
} from "@/components/admin/team-engagement/pack/PackLeadershipViews";
import { TemplateLibraryAdminBody } from "@/components/admin/team-engagement/pack/TemplateLibraryAdminBody";
import { EngagementPageIntro, EngagementPremiumSection } from "@/components/admin/team-engagement/EngagementAdminChrome";
import {
  AccessAdminBody,
  AiPolicyAdminBody,
  AnalyticsAdminBody,
  AnnouncementsAdminBody,
  DepartmentsAdminBody,
  DevelopmentAdminBody,
  FeatureControlsAdminBody,
  FeedbackAdminBody,
  IntegrationsAdminBody,
  PermissionsAdminBody,
  ProgramsAdminBody,
  ReportsAdminBody,
  RetentionAdminBody,
  SecurityAdminBody,
  SettingsAdminBody,
  SystemHealthAdminBody,
  WorkloadAdminBody
} from "@/components/admin/team-engagement/LeadershipManagementViews";

const TrainingManagementPanel = dynamic(
  () => import("@/components/admin/team-engagement/training/TrainingManagementPanel"),
  {
    ssr: false,
    loading: () => <p className="admin-muted">Loading training management…</p>
  }
);

type NavItem = { id: string; label: string; icon: string; view: string };
type NavGroup = { id: string; label: string; items: NavItem[] };

type ContextPayload = {
  actor: {
    userId: string;
    name: string;
    tier: string | null;
    tierLabel: string | null;
    permissions: string[];
    scope: { all: boolean; label: string; departments: { key: string; label: string }[] };
  };
  nav: NavGroup[];
  defaultSection: string | null;
  storageReady: boolean;
  migration: string;
  features: Record<string, boolean>;
};

function TeIcon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span
      className={`ro-te-icon ${className}`.trim()}
      style={{
        backgroundColor: "currentColor",
        maskImage: `url(/assets/ruffops/team-engagement/icons/${name}.svg)`,
        WebkitMaskImage: `url(/assets/ruffops/team-engagement/icons/${name}.svg)`,
        maskRepeat: "no-repeat",
        maskPosition: "center",
        maskSize: "contain"
      }}
      aria-hidden
    />
  );
}

function tierClass(tier: string | null) {
  if (tier === "super_admin") return "ro-te-role ro-te-role--super-admin";
  if (tier === "admin") return "ro-te-role ro-te-role--admin";
  if (tier === "management") return "ro-te-role ro-te-role--management";
  return "ro-te-role";
}

function EmptyIllustration({ name, title, body }: { name: string; title: string; body: string }) {
  return (
    <div className="ro-te-empty">
      <img src={`/assets/ruffops/team-engagement/illustrations/${name}.svg`} alt="" className="ro-te-empty__art" />
      <h3>{title}</h3>
      <p className="ro-te-muted">{body}</p>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="ro-te-card ro-te-stat">
      <div className="ro-te-muted ro-te-stat__label">{label}</div>
      <div className="ro-te-stat__value">{value}</div>
      {hint ? <div className="ro-te-muted ro-te-stat__hint">{hint}</div> : null}
    </div>
  );
}

function OverviewBody({ data }: { data: Record<string, unknown> }) {
  const headcount = data.headcount as { total?: number; byDepartment?: { label: string; count: number }[] } | undefined;
  const recognition = data.recognition as { published?: number; participation?: { authors: number; recipients: number; team: number } } | undefined;
  const moderation = data.moderation as { pending?: number; reported?: number; escalated?: number } | null | undefined;
  const recent = (data.recentBarkOuts as Array<{ recipientName: string; authorName: string; categoryLabel: string; message: string }>) ?? [];
  return (
    <div className="ro-te-stack">
      <EngagementPageIntro title="Team Engagement overview" lede="Headcount, recognition, moderation, and the latest Bark Outs in your scope." />
      <div className="ro-te-stat-grid">
        <StatCard label="Team headcount" value={headcount?.total ?? "—"} />
        <StatCard label="Recognitions (30 days)" value={recognition?.published ?? 0} />
        {moderation ? (
          <>
            <StatCard label="Pending moderation" value={moderation.pending ?? 0} />
            <StatCard label="Open reports" value={moderation.reported ?? 0} />
          </>
        ) : null}
      </div>
      <EngagementPremiumSection title="Recent Bark Outs">
        {recent.length === 0 ? (
          <EmptyIllustration name="empty-bark-outs" title="No Bark Outs yet" body="When teammates recognize each other, the latest posts show up here." />
        ) : (
          <ul className="ro-te-list">
            {recent.map((row, index) => (
              <li key={index} className="ro-te-list__item">
                <strong>{row.recipientName}</strong>
                <span className="ro-te-muted"> · {row.categoryLabel}</span>
                <p>{row.message}</p>
                <p className="ro-te-muted ro-te-list__meta">From {row.authorName}</p>
              </li>
            ))}
          </ul>
        )}
      </EngagementPremiumSection>
    </div>
  );
}

function TableBody({ rows, columns }: { rows: Record<string, unknown>[]; columns: { key: string; label: string }[] }) {
  if (!rows.length) {
    return <EmptyIllustration name="empty-staff" title="Nothing to show" body="There are no records in this view for your scope yet." />;
  }
  return (
    <div className="ro-te-table-wrap">
      <table className="ro-te-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={String(row.id ?? row.userId ?? index)}>
              {columns.map((col) => (
                <td key={col.key}>{String(row[col.key] ?? "—")}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BarkOutList({ items }: { items: Record<string, unknown>[] }) {
  if (!items.length) return <EmptyIllustration name="empty-bark-outs" title="No Bark Outs" body="Adjust filters or check back after teammates post recognition." />;
  return (
    <ul className="ro-te-list">
      {items.map((item) => (
        <li key={String(item.id)} className="ro-te-list__item">
          <div className="ro-te-list__row">
            <strong>{String(item.recipientName ?? item.recipient_name ?? "Teammate")}</strong>
            <span className="ro-te-muted"> · {String(item.categoryLabel ?? item.status ?? "")}</span>
          </div>
          <p>{String(item.message ?? "")}</p>
          <p className="ro-te-muted ro-te-list__meta">
            {String(item.authorName ?? item.author_name ?? "")}
            {item.publishedAt ? ` · ${new Date(String(item.publishedAt)).toLocaleDateString()}` : null}
          </p>
        </li>
      ))}
    </ul>
  );
}

function ModerationBody({
  data,
  onAction
}: {
  data: Record<string, unknown>;
  onAction: (action: string, payload: Record<string, unknown>) => Promise<void>;
}) {
  const items = (data.items as Record<string, unknown>[]) ?? [];
  const repeats = (data.repeatViolations as Array<{ name: string; count: number }>) ?? [];
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [escalateNotes, setEscalateNotes] = useState<Record<string, string>>({});
  const [removeNotes, setRemoveNotes] = useState<Record<string, string>>({});
  const [reportRemoveNotes, setReportRemoveNotes] = useState<Record<string, string>>({});
  async function act(id: string, action: string, payload: Record<string, unknown> = {}) {
    setBusyId(id);
    setActionError(null);
    try {
      await onAction(action, { id, ...payload });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "That action failed.");
    } finally {
      setBusyId(null);
    }
  }
  if (!items.length) {
    return (
      <div className="ro-te-stack">
        {repeats.length ? (
          <EngagementPremiumSection title="Repeat policy outcomes (90 days)">
            <ul className="ro-te-list">
              {repeats.map((row) => (
                <li key={row.name}>
                  {row.name} <span className="ro-te-muted">· {row.count} outcomes</span>
                </li>
              ))}
            </ul>
          </EngagementPremiumSection>
        ) : null}
        <EmptyIllustration name="empty-bark-outs" title="Moderation queue is clear" body="New submissions that need a person will land here." />
      </div>
    );
  }
  return (
    <div className="ro-te-stack">
      {actionError ? <p className="ro-te-error">{actionError}</p> : null}
      {repeats.length ? (
        <EngagementPremiumSection title="Repeat policy outcomes (90 days)">
          <ul className="ro-te-list">
            {repeats.map((row) => (
              <li key={row.name}>
                {row.name} <span className="ro-te-muted">· {row.count} outcomes</span>
              </li>
            ))}
          </ul>
        </EngagementPremiumSection>
      ) : null}
      <EngagementPremiumSection
        title="Moderation queue"
        description="Approvals, escalations, and removals sync to Bark Outs and employee feeds. Notes are required for removals and escalations."
      >
      <ul className="ro-te-list">
        {items.map((item) => {
          const id = String(item.id);
          const busy = busyId === id;
          const reports = (item.reports as Array<{ id: string; reason: string; status: string }>) ?? [];
          const openReports = reports.filter((report) => report.status === "open");
          return (
            <li key={id} className="ro-te-list__item ro-te-mod-item">
              <p>{String(item.message ?? "")}</p>
              <p className="ro-te-muted">
                {String(item.authorName)} → {String(item.recipientName)}
                {item.openReportCount ? ` · ${String(item.openReportCount)} open report(s)` : ""}
                {item.escalated ? " · Escalated" : ""}
              </p>
              {openReports.length ? (
                <ul className="ro-te-list">
                  {openReports.map((report) => (
                    <li key={report.id} className="ro-te-muted">
                      Report: {report.reason}
                      <div className="ro-te-actions">
                        <button
                          type="button"
                          className="ro-te-btn ro-te-btn--ghost"
                          disabled={busy}
                          onClick={() =>
                            void act(id, "resolve_report", { reportId: report.id, resolution: "keep", note: "Kept after review." })
                          }
                        >
                          Keep post
                        </button>
                        <div className="ro-te-stack" style={{ marginTop: 6, gap: 6 }}>
                          <input
                            className="ro-te-input"
                            placeholder="Removal note (required)"
                            value={reportRemoveNotes[report.id] ?? ""}
                            disabled={busy}
                            onChange={(event) =>
                              setReportRemoveNotes((prev) => ({ ...prev, [report.id]: event.target.value }))
                            }
                          />
                          <button
                            type="button"
                            className="ro-te-btn ro-te-btn--ghost"
                            disabled={busy || (reportRemoveNotes[report.id] ?? "").trim().length < 5}
                            onClick={() => {
                              const note = (reportRemoveNotes[report.id] ?? "").trim();
                              void act(id, "resolve_report", { reportId: report.id, resolution: "remove", note, reason: "other" });
                            }}
                          >
                            Remove post
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="ro-te-actions">
                {item.canDecide !== false ? (
                  <>
                    <button type="button" className="ro-te-btn ro-te-btn--primary" disabled={busy} onClick={() => void act(id, "approve_bark_out")}>
                      Approve
                    </button>
                    <button type="button" className="ro-te-btn ro-te-btn--ghost" disabled={busy} onClick={() => void act(id, "reject_bark_out")}>
                      Reject
                    </button>
                  </>
                ) : (
                  <p className="ro-te-muted">{String(item.decideBlockedReason ?? "You cannot decide on this item in your scope.")}</p>
                )}
              </div>
              {item.canDecide !== false ? (
                <div className="ro-te-stack" style={{ marginTop: 8, gap: 10 }}>
                  <label className="ro-te-field">
                    Escalation note for Admins
                    <input
                      value={escalateNotes[id] ?? ""}
                      disabled={busy}
                      placeholder="Why this needs Admin review (min 5 characters)"
                      onChange={(event) => setEscalateNotes((prev) => ({ ...prev, [id]: event.target.value }))}
                    />
                    <button
                      type="button"
                      className="ro-te-btn ro-te-btn--ghost"
                      style={{ marginTop: 6, alignSelf: "flex-start" }}
                      disabled={busy || (escalateNotes[id] ?? "").trim().length < 5}
                      onClick={() => void act(id, "escalate_bark_out", { note: (escalateNotes[id] ?? "").trim() })}
                    >
                      Escalate
                    </button>
                  </label>
                  <label className="ro-te-field">
                    Removal note
                    <input
                      value={removeNotes[id] ?? ""}
                      disabled={busy}
                      placeholder="Why this post is removed (min 5 characters)"
                      onChange={(event) => setRemoveNotes((prev) => ({ ...prev, [id]: event.target.value }))}
                    />
                    <button
                      type="button"
                      className="ro-te-btn ro-te-btn--ghost"
                      style={{ marginTop: 6, alignSelf: "flex-start" }}
                      disabled={busy || (removeNotes[id] ?? "").trim().length < 5}
                      onClick={() => void act(id, "remove_bark_out", { reason: "other", note: (removeNotes[id] ?? "").trim() })}
                    >
                      Remove
                    </button>
                  </label>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      </EngagementPremiumSection>
    </div>
  );
}

function viewBody(
  view: string,
  data: unknown,
  onAction: (action: string, payload: Record<string, unknown>) => Promise<void>,
  onRefresh: () => void
) {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (view === "pack_overview") return <PackOverviewBody data={record} onRefresh={onRefresh} />;
  if (view === "pack_goals_admin") return <PackGoalsAdminBody data={record} onRefresh={onRefresh} />;
  if (view === "employee_voice_admin") return <EmployeeVoiceAdminBody data={record} onRefresh={onRefresh} />;
  if (view === "fun_zone_admin") return <FunZoneAdminBody data={record} onRefresh={onRefresh} />;
  if (view === "pack_ideas_admin") return <PackIdeasAdminBody data={record} onRefresh={onRefresh} />;
  if (view === "pack_milestones_admin") return <PackMilestonesAdminBody onSync={onRefresh} />;
  if (view === "template_library_admin") return <TemplateLibraryAdminBody data={record} onRefresh={onRefresh} />;
  if (view === "training_lms_admin") return <TrainingManagementPanel />;
  if (view === "overview") return <OverviewBody data={record} />;
  if (view === "staff") {
    const items = (record.items as Record<string, unknown>[]) ?? [];
    return (
      <TableBody
        rows={items}
        columns={[
          { key: "name", label: "Name" },
          { key: "title", label: "Title" },
          { key: "departmentLabel", label: "Department" },
          { key: "roleLabel", label: "Role" }
        ]}
      />
    );
  }
  if (view === "bark_outs") return <BarkOutList items={(record.items as Record<string, unknown>[]) ?? []} />;
  if (view === "moderation") return <ModerationBody data={record} onAction={onAction} />;
  if (view === "analytics") return <AnalyticsAdminBody data={record} />;
  if (view === "feedback") return <FeedbackAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "announcements") return <AnnouncementsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "programs") return <ProgramsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "development") return <DevelopmentAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "workload") return <WorkloadAdminBody data={record} />;
  if (view === "departments") return <DepartmentsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "settings") return <SettingsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "reports") return <ReportsAdminBody data={record} />;
  if (view === "security") return <SecurityAdminBody data={record} />;
  if (view === "integrations") return <IntegrationsAdminBody data={record} />;
  if (view === "system_health") return <SystemHealthAdminBody data={record} />;
  if (view === "access" || view === "management_access" || view === "admin_management") return <AccessAdminBody data={record} />;
  if (view === "permissions") return <PermissionsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "ai_policy") return <AiPolicyAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "retention") return <RetentionAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "features") return <FeatureControlsAdminBody data={record} onAction={onAction} onRefresh={onRefresh} />;
  if (view === "audit") {
    const items = (record.items as Record<string, unknown>[]) ?? [];
    return (
      <TableBody
        rows={items.map((row) => ({
          ...row,
          at: row.occurredAt ? new Date(String(row.occurredAt)).toLocaleString() : row.occurred_at
        }))}
        columns={[
          { key: "at", label: "When" },
          { key: "actorName", label: "Who" },
          { key: "action", label: "Action" },
          { key: "targetLabel", label: "Target" }
        ]}
      />
    );
  }
  return (
    <EmptyIllustration
      name="empty-staff"
      title="This screen is not available"
      body={`The workspace does not recognize view "${view}". Refresh or pick another section from the sidebar.`}
    />
  );
}

const VIEWS_WITHOUT_STORAGE = new Set(["template_library_admin", "training_lms_admin", "system_health", "integrations"]);

export default function TeamEngagementPanel() {
  const [context, setContext] = useState<ContextPayload | null>(null);
  const [active, setActive] = useState<NavItem | null>(null);
  const [viewCache, setViewCache] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [viewLoading, setViewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const navInitialized = useRef(false);
  const activeIdRef = useRef<string | null>(null);
  const viewCacheRef = useRef<Record<string, unknown>>({});

  const loadContext = useCallback(async (opts?: { preserveNav?: boolean }) => {
    const initialLoad = !navInitialized.current;
    if (initialLoad) setLoading(true);
    setError(null);
    try {
      const { ok, status, body } = await fetchAdminJson<ContextPayload & { error?: string; code?: string }>(
        "/api/admin/team-engagement?view=context"
      );
      if (!ok) {
        setContext(null);
        setError(body.error ?? (status === 403 ? "You do not have access to Manage Team Engagement." : "Team Engagement could not load."));
        return;
      }
      setContext(body);
      const items = body.nav.flatMap((group) => group.items);
      const pick = items.find((item) => item.id === body.defaultSection) ?? items[0] ?? null;
      if (!navInitialized.current) {
        setActive(pick);
        activeIdRef.current = pick?.id ?? null;
        navInitialized.current = true;
      } else if (opts?.preserveNav && activeIdRef.current) {
        const still = items.find((item) => item.id === activeIdRef.current) ?? pick;
        setActive(still);
        activeIdRef.current = still?.id ?? null;
      }
    } catch (err) {
      setError(humanizeUnknownError(err, "Team Engagement could not load."));
    } finally {
      if (initialLoad) setLoading(false);
    }
  }, []);

  const loadView = useCallback(
    async (item: NavItem | null) => {
      if (!item) return;
      if (!context?.storageReady && !VIEWS_WITHOUT_STORAGE.has(item.view)) return;
      const hadData = Object.prototype.hasOwnProperty.call(viewCacheRef.current, item.view);
      setViewLoading(!hadData);
      setViewError(null);
      try {
        const { ok, body } = await fetchAdminJson(`/api/admin/team-engagement?view=${encodeURIComponent(item.view)}`);
        if (!ok) {
          if (!hadData) {
            const next = { ...viewCacheRef.current };
            delete next[item.view];
            viewCacheRef.current = next;
            setViewCache(next);
          }
          setViewError((body as { error?: string }).error ?? "This section could not load.");
          return;
        }
        const next = { ...viewCacheRef.current, [item.view]: body };
        viewCacheRef.current = next;
        setViewCache(next);
        setViewError(null);
      } catch (err) {
        if (!hadData) {
          const next = { ...viewCacheRef.current };
          delete next[item.view];
          viewCacheRef.current = next;
          setViewCache(next);
        }
        setViewError(humanizeUnknownError(err, "This section could not load."));
      } finally {
        setViewLoading(false);
      }
    },
    [context?.storageReady]
  );

  const postAction = useCallback(
    async (action: string, payload: Record<string, unknown>) => {
      const { ok, body } = await fetchAdminJson("/api/admin/team-engagement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...payload })
      });
      if (!ok) throw new Error((body as { error?: string }).error ?? "That action failed.");
      if (active) await loadView(active);
    },
    [active, loadView]
  );

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    void loadView(active);
  }, [active, loadView]);

  if (loading) {
    return <p className="ro-te-muted p-4">Loading Team Engagement…</p>;
  }

  if (error || !context) {
    return (
      <div className="ro-te-shell ro-te-shell--denied">
        <EmptyIllustration
          name="access-denied"
          title="Manage Team Engagement"
          body={error ?? "You do not have access to this workspace."}
        />
      </div>
    );
  }

  const storageBanner = !context.storageReady ? (
    <div className="ro-te-banner ro-te-banner--warn" style={{ marginBottom: 12 }}>
      Core Team Engagement storage is not ready. Run {context.migration} in Supabase. Template Library catalog remains available offline.
    </div>
  ) : null;

  const premiumManage = active?.view !== "analytics";

  return (
    <div className="ro-te-shell ro-te-shell--manage-header">
      {storageBanner}
      <header className="ro-te-header">
        <div>
          <h2 className="ro-te-header__title">Manage Team Engagement</h2>
          <p className="ro-te-muted">
            {context.actor.scope.label}
            {context.actor.tierLabel ? (
              <>
                {" "}
                · <span className={tierClass(context.actor.tier)}>{context.actor.tierLabel}</span>
              </>
            ) : null}
          </p>
        </div>
        <button type="button" className="ro-te-btn ro-te-btn--ghost" onClick={() => void loadContext({ preserveNav: true })}>
          Refresh
        </button>
      </header>
      <div className="ro-te-layout">
        <nav className="ro-te-sidebar" aria-label="Team Engagement sections">
          {context.nav.map((group) => (
            <div key={group.id} className="ro-te-sidebar__group">
              <div className="ro-te-sidebar__label">{group.label}</div>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`ro-te-sidebar__link ${active?.id === item.id ? "ro-te-sidebar__link--active" : ""}`}
                      onClick={() => {
                        activeIdRef.current = item.id;
                        setActive(item);
                      }}
                    >
                      <TeIcon name={item.icon} />
                      <span>{item.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <main className={`ro-te-main${premiumManage ? " ro-te-main--premium" : ""}`}>
          {premiumManage ? <h3 className="ro-te-main__title">{active?.label ?? "Overview"}</h3> : null}
          {viewLoading && active && !Object.prototype.hasOwnProperty.call(viewCache, active.view) ? (
            <p className="ro-te-muted">Loading…</p>
          ) : null}
          {viewError ? <p className="ro-te-error">{viewError}</p> : null}
          {active && !viewError && !context.storageReady && !VIEWS_WITHOUT_STORAGE.has(active.view) ? (
            <EmptyIllustration
              name="empty-staff"
              title="Storage not ready"
              body={`Run supabase/migrations/103_team_engagement.sql through 112_team_engagement_commit_templates.sql in the Supabase SQL Editor, then click Refresh.`}
            />
          ) : null}
          {active &&
          !viewError &&
          (context.storageReady || VIEWS_WITHOUT_STORAGE.has(active.view)) &&
          Object.prototype.hasOwnProperty.call(viewCache, active.view)
            ? viewBody(active.view, viewCache[active.view], postAction, () => void loadView(active))
            : null}
        </main>
      </div>
    </div>
  );
}
