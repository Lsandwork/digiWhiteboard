"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { CastKeeperProvider, useCastKeeperContext } from "@/hooks/useCastKeeper";
import { retainSlowHardRefresh } from "@/lib/tv-hard-refresh";
import { TlBoardClock, useLaBoardNow } from "@/components/boards/TlBoardClock";
import {
  currentMedicationPeriodAt,
  laServiceDate,
  formatLaBoardClock,
  periodLabel
} from "@/lib/tl-digi-board/medication-windows";
import { TL_GINGR_SYNC_STALE_MS } from "@/lib/tl-digi-board/constants";
import { withBrowserSupabase } from "@/lib/supabase/browser";
import { tlDogPhotoCandidates } from "@/lib/tl-digi-board/animal-photos";
import { splitMedicationDisplayNotes } from "@/lib/tl-digi-board/medication-notes";
import type { TlFeedingRecord } from "@/lib/tl-digi-board/gingr-feeding";
import type {
  TlBoardAdditionalServiceRow,
  TlBoardDisplayState,
  TlBoardMedicationRow,
  TlDigiBoardSnapshot,
  TlGingrMedicationRecord
} from "@/lib/tl-digi-board/types";
import {
  didTlBoardRecover,
  headerLabelForKind,
  headerLastSyncText,
  headerPeriodText,
  mergeTlBoardClientPayload,
  planTlBoardRefresh,
  resolveTlCardKind,
  resolveTlHeaderKind,
  shouldResyncOnWake,
  TL_BOARD_CLIENT_FETCH_TIMEOUT_MS,
  type TlCardKind
} from "@/lib/tl-digi-board/display-state";
import {
  TL_DAILY_TEAM_REMINDERS,
  shouldShowDailyTeamRemindersForServices
} from "@/lib/tl-digi-board/daily-team-reminders";
import {
  TL_MEDICATIONS_FOCUS_REMINDERS,
  shouldUseMedicationsFocusLayout
} from "@/lib/tl-digi-board/medications-focus-layout";
import "./tl-alerts-reminders-board.css";
import { TlBoardPushTakeover } from "@/components/boards/TlBoardPushTakeover";
import { DisplayClosedHoursGate } from "@/components/display/DisplayClosedHoursGate";

type BoardPayload = TlDigiBoardSnapshot & {
  config?: { displayTitle?: string; enabled?: boolean };
  reminders?: Array<{
    id: string;
    title: string;
    message: string;
    scheduledTime: string;
  }>;
  error?: string;
  canSync?: boolean;
};

const FITDOG_LOGO = "/assets/fitdog/fitdog-logo-white.svg";
const TL_BOARD_LAST_GOOD_KEY = "fitdog-tl-board-last-good";

/** Passive TV pagination for unusually long Additional Services lists. */
const TL_SERVICES_PAGE_INTERVAL_MS = 10_000;
const TL_SERVICES_PAGE_SIZE_WITH_REMINDERS = 6;
const TL_SERVICES_PAGE_SIZE_EXPANDED = 14;

function payloadHasRows(payload: BoardPayload | null) {
  if (!payload) return false;
  return Boolean(
    payload.medications?.length ||
      payload.overdue?.length ||
      payload.current?.length ||
      payload.additionalServices?.length ||
      payload.meta?.lastSuccessfulSyncAt
  );
}

function usePassiveServicePages<T>(items: T[], pageSize: number, intervalMs: number) {
  const pageCount = Math.max(1, items.length === 0 ? 1 : Math.ceil(items.length / pageSize));
  const [pageTick, setPageTick] = useState(0);

  useEffect(() => {
    if (pageCount <= 1) return;
    const id = window.setInterval(() => {
      setPageTick((previous) => previous + 1);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [pageCount, intervalMs, items.length, pageSize]);

  const safePage = pageTick % pageCount;
  const start = safePage * pageSize;
  const end = Math.min(start + pageSize, items.length);
  return {
    pageItems: items.slice(start, end),
    start: items.length ? start + 1 : 0,
    end,
    total: items.length,
    pageCount
  };
}

function scheduleBadge(row: TlBoardMedicationRow) {
  if (row.displayStatus === "overdue" && row.overdueSourcePeriod) {
    return `OVERDUE • ${periodLabel(row.overdueSourcePeriod)}`;
  }
  if (row.scheduleKind === "other_special") {
    return `OTHER / SPECIAL • ${row.gingrScheduleLabel}`;
  }
  if (row.scheduleKind === "am" || row.scheduleKind === "mid_day" || row.scheduleKind === "pm") {
    return periodLabel(row.scheduleKind);
  }
  return row.gingrScheduleLabel;
}

function medicationStatusLabel(row: TlBoardMedicationRow) {
  if (row.displayStatus === "verification_required") return "VERIFY IN GINGR";
  if (row.displayStatus === "not_current_period") return "UPCOMING";
  const gingrLabel = row.gingrReportStatusLabel?.trim();
  if (gingrLabel) return gingrLabel.toUpperCase();
  if (row.displayStatus === "overdue") return "NOT ADMINISTERED";
  if (row.displayStatus === "administered") {
    return row.administrationStatus === "owner_administered" ? "OWNER ADMINISTERED" : "ADMINISTERED";
  }
  if (row.displayStatus === "prepared") return "PREPARED";
  if (row.displayStatus === "refused") {
    return row.administrationStatus === "unable_to_administer" ? "UNABLE TO ADMINISTER" : "REFUSED";
  }
  if (row.displayStatus === "partially_administered") return "PARTIALLY ADMINISTERED";
  return "NEEDS MEDICATION";
}

function MedicationNotesCell({ row }: { row: TlBoardMedicationRow }) {
  const display = splitMedicationDisplayNotes(row);
  if (!display.instructions && !display.notes) return <span className="tl-table__muted">—</span>;
  if (display.instructions && display.notes) {
    return (
      <div className="tl-table__notes-stack">
        <p className="tl-table__instruction-text">{display.instructions}</p>
        <p className="tl-table__notes">
          <span className="tl-table__notes-label">Notes</span>
          {display.notes}
        </p>
      </div>
    );
  }
  const text = display.notes || display.instructions;
  return (
    <div className="tl-table__notes-stack">
      <p className="tl-table__notes">
        <span className="tl-table__notes-label">Notes</span>
        {text}
      </p>
    </div>
  );
}

function formatAdminTime(iso: string | null) {
  if (!iso) return null;
  try {
    return formatLaBoardClock(new Date(iso));
  } catch {
    return null;
  }
}

function DogPhoto({
  animalId,
  dogName,
  photoUrl
}: {
  animalId: string;
  dogName: string;
  photoUrl: string | null;
}) {
  const candidates = useMemo(
    () => tlDogPhotoCandidates(animalId, photoUrl),
    [animalId, photoUrl]
  );
  const candidateKey = JSON.stringify(candidates);
  const [failures, setFailures] = useState<{ key: string; urls: string[] } | null>(null);
  const failedUrls = failures?.key === candidateKey ? failures.urls : [];
  const src = candidates.find((url) => !failedUrls.includes(url)) ?? null;

  if (!src) {
    return (
      <div className="tl-table__photo tl-table__photo--placeholder" aria-hidden>
        {dogName.slice(0, 1).toUpperCase()}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="tl-table__photo"
      // Each candidate is retired permanently. Tracking only the last failure
      // made the board alternate between two dead URLs forever.
      onError={() => setFailures({ key: candidateKey, urls: [...failedUrls, src] })}
    />
  );
}

function MedicationTableRow({ row }: { row: TlBoardMedicationRow }) {
  const tone =
    row.displayStatus === "overdue"
      ? "tl-table__row--overdue tl-table__row--overdue-flash"
      : row.displayStatus === "needs_medication" ||
          row.displayStatus === "prepared" ||
          row.displayStatus === "partially_administered"
        ? "tl-table__row--needs"
        : row.displayStatus === "refused"
          ? "tl-table__row--overdue"
          : row.displayStatus === "administered" ? "tl-table__row--done" : "";

  return (
    <tr className={`tl-table__row ${tone}`}>
      <td>
        <div className="tl-table__dog">
          <DogPhoto animalId={row.gingrAnimalId} dogName={row.dogName} photoUrl={row.photoUrl} />
          <div>
            <strong className="tl-table__dog-name">{row.dogName}</strong>
          </div>
        </div>
      </td>
      <td className="tl-table__lodging">{row.lodgingLabel || "—"}</td>
      <td className="tl-table__schedule">{scheduleBadge(row)}</td>
      <td className="tl-table__med">{row.medicationName}</td>
      <td className="tl-table__dose">{row.dosage || "—"}</td>
      <td className="tl-table__instructions">
        <MedicationNotesCell row={row} />
      </td>
      <td className="tl-table__status-cell">
        <span className={`tl-badge tl-badge--${row.displayStatus}`}>{medicationStatusLabel(row)}</span>
        {row.displayStatus === "administered" || row.administrationStatus === "owner_administered" ? (
          <span className="tl-table__status-detail">
            {[formatAdminTime(row.administeredAt), row.administeredBy || "Recorded in Gingr"].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

function ServiceTableRow({ row }: { row: TlBoardAdditionalServiceRow }) {
  const isUnknown = row.displayStatus === "completion_unknown";
  return (
    <tr className={`tl-table__row tl-table__row--service ${isUnknown ? "tl-table__row--unknown" : ""}`}>
      <td>
        <div className="tl-table__dog">
          <DogPhoto animalId={row.gingrAnimalId} dogName={row.dogName} photoUrl={row.photoUrl} />
          <div>
            <strong className="tl-table__dog-name">{row.dogName}</strong>
          </div>
        </div>
      </td>
      <td className="tl-table__service">{row.serviceName}</td>
      <td className="tl-table__status-cell">
        <span className={`tl-badge ${isUnknown ? "tl-badge--completion_unknown" : "tl-badge--needs_completion"}`}>
          {isUnknown ? "COMPLETION UNKNOWN" : "NEEDS COMPLETION"}
        </span>
      </td>
    </tr>
  );
}

function BoardInner() {
  const castKeeper = useCastKeeperContext();
  useEffect(() => retainSlowHardRefresh(), []);
  const now = useLaBoardNow();
  const [snapshot, setSnapshot] = useState<BoardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualSync, setManualSync] = useState(false);
  const [hasResolved, setHasResolved] = useState(false);
  const [retryInSec, setRetryInSec] = useState<number | null>(null);
  const snapshotRef = useRef<BoardPayload | null>(null);
  const failCountRef = useRef(0);
  const lastAttemptRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadRef = useRef<() => Promise<void>>(async () => undefined);

  const clearTimers = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (countdownRef.current != null) {
      window.clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }, []);

  const scheduleNext = useCallback(
    (boardState: TlBoardDisplayState | null, consecutiveFailures: number) => {
      clearTimers();
      const plan = planTlBoardRefresh({ consecutiveFailures, boardState });
      if (plan.delayMs <= 0) {
        void loadRef.current();
        return;
      }
      const dueAt = Date.now() + plan.delayMs;
      const showRetry = consecutiveFailures > 0 || boardState === "CONNECTION_ERROR";
      setRetryInSec(showRetry ? Math.ceil(plan.delayMs / 1000) : null);
      if (showRetry) {
        countdownRef.current = window.setInterval(() => {
          const remaining = Math.max(0, Math.ceil((dueAt - Date.now()) / 1000));
          setRetryInSec(remaining);
        }, 1000);
      }
      timerRef.current = window.setTimeout(() => {
        void loadRef.current();
      }, plan.delayMs);
    },
    [clearTimers]
  );

  const load = useCallback(
    async () => {
      if (abortRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), TL_BOARD_CLIENT_FETCH_TIMEOUT_MS);
      lastAttemptRef.current = Date.now();
      try {
        const res = await fetch("/api/boards/tl-alerts-reminders", { cache: "no-store", signal: controller.signal });
        const json = (await res.json().catch(() => ({}))) as BoardPayload;
        if (abortRef.current !== controller) return;
        if (res.status === 401 || res.status === 403) {
          snapshotRef.current = null;
          setSnapshot(null);
          setError("Team Lead care access required.");
          setHasResolved(true);
          clearTimers();
          return;
        }
        const payload = json.meta ? json : null;
        if (!payload) {
          throw new Error(json.error || "Failed to load board.");
        }
        const merged = mergeTlBoardClientPayload(snapshotRef.current, payload) as BoardPayload;
        const previousState = snapshotRef.current?.meta.boardState ?? null;
        const nextState = merged.meta.boardState;
        const recovered = didTlBoardRecover({ previousState, nextState });
        const usable = payloadHasRows(merged);
        const syncFailed =
          !usable &&
          (nextState === "CONNECTION_ERROR" ||
            nextState === "PARTIAL_DATA_ERROR" ||
            Boolean(merged.error) ||
            !res.ok);

        snapshotRef.current = merged;
        setSnapshot(merged);
        setHasResolved(true);
        if (syncFailed) {
          failCountRef.current += 1;
          setError(merged.meta.lastError || json.error || "Gingr is temporarily unavailable.");
        } else {
          failCountRef.current = 0;
          setError(null);
          if (recovered) {
            setRetryInSec(null);
          }
          castKeeper?.markDataFresh();
        }
        scheduleNext(nextState, failCountRef.current);
      } catch (err) {
        if (abortRef.current !== controller) return;
        failCountRef.current += 1;
        setHasResolved(true);
        const timedOut =
          (err instanceof DOMException && err.name === "AbortError") ||
          (err instanceof Error && (err.name === "AbortError" || /aborted|timed out/i.test(err.message)));
        setError(timedOut ? "Board request timed out. Check Gingr directly." : "Unable to verify. Check Gingr directly.");
        scheduleNext(snapshotRef.current?.meta.boardState ?? "CONNECTION_ERROR", failCountRef.current);
      } finally {
        window.clearTimeout(timeoutId);
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [castKeeper, clearTimers, scheduleNext]
  );

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    try {
      window.localStorage.removeItem(TL_BOARD_LAST_GOOD_KEY);
    } catch {
      // A blocked storage API does not prevent a fresh authorized read.
    }
    const unsubscribe = withBrowserSupabase((client) => {
      if (!client) return;
      const channel = client.channel("ruffops-tl-care-sync")
        .on("broadcast", { event: "refetch" }, () => {
          // Broadcast is a public hint. The authorized fetch and its regular poll
          // remain authoritative, even if another subscriber floods the topic.
          if (Date.now() - (lastAttemptRef.current ?? 0) >= 5_000) void loadRef.current();
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void loadRef.current();
        });
      return () => { void client.removeChannel(channel); };
    });
    void loadRef.current();

    function maybeWakeSync() {
      if (
        shouldResyncOnWake({
          lastAttemptAtMs: lastAttemptRef.current,
          nowMs: Date.now(),
          boardState: snapshotRef.current?.meta.boardState ?? "INITIAL_LOADING"
        })
      ) {
        void loadRef.current();
      }
    }

    function onVisible() {
      if (document.visibilityState === "visible") maybeWakeSync();
    }
    function onFocus() {
      maybeWakeSync();
    }
    function onOnline() {
      void loadRef.current();
    }

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      clearTimers();
      unsubscribe?.();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
    // Initial mount only — load/schedule live in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const phase = hasResolved ? "resolved" : "initial";
  const title = snapshot?.config?.displayTitle || "Team Lead Alerts + Reminders";
  const summary = snapshot?.summary;
  const servicesSummary = snapshot?.servicesSummary;
  const meta = snapshot?.meta;
  const periodText = headerPeriodText(meta?.currentPeriod, now ? currentMedicationPeriodAt(now) : null);

  const headerKind = manualSync || meta?.synchronizing ? "syncing" : error ? "issue" : resolveTlHeaderKind({
    phase,
    boardState: meta?.boardState,
    gingrSyncHealth: meta?.gingrSyncHealth
  });
  const syncClass =
    headerKind === "live"
      ? "tl-sync--live"
      : headerKind === "delayed" || headerKind === "stale"
        ? "tl-sync--delayed"
        : headerKind === "syncing"
          ? "tl-sync--syncing"
          : "tl-sync--issue";
  const syncLabel = headerLabelForKind(headerKind);

  function formatSyncTime(value: string | null | undefined) {
    const time = Date.parse(value ?? "");
    return Number.isFinite(time) ? new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "medium"
    }).format(time) + " PT" : null;
  }

  const lastSync = headerLastSyncText({ phase, formattedSuccess: formatSyncTime(meta?.lastSuccessfulSyncAt) });
  const medicationSync = meta?.lastMedicationSyncAt ?? meta?.lastSuccessfulSyncAt;
  const feeding = snapshot?.feeding;
  const feedingSync = feeding?.lastSuccessfulSyncAt ?? (feeding?.verified ? feeding.checkedAt : null);
  const day = now ? laServiceDate(now) : null;
  const currentRows = snapshot?.current.filter((row) => row.serviceDate === day) ?? [];
  const lastKnownOverdue = snapshot?.overdue.filter((row) => row.serviceDate === day) ?? [];
  const clock = now?.getTime() ?? Date.parse(snapshot?.generatedAt ?? "");
  const isCurrent = (value: string | null | undefined) => {
    const time = Date.parse(value ?? "");
    const age = clock - time;
    return day !== null && age >= 0 && age <= TL_GINGR_SYNC_STALE_MS && laServiceDate(new Date(time)) === day;
  };
  const verifiedMedicationData = !error && meta?.medicationsHealth === "ok" && isCurrent(medicationSync);
  const verifiedFeedingData = feeding?.verified === true && !error && isCurrent(feedingSync) &&
    feeding.rows.every((row) => row.serviceDate === day);
  const overdueRows = verifiedMedicationData ? lastKnownOverdue : [];
  const medicationRows = snapshot
    ? [
        ...overdueRows,
        ...currentRows.filter((row) =>
          verifiedMedicationData && (row.displayStatus === "needs_medication" || row.displayStatus === "prepared")
        )
      ]
    : [];

  const serviceRows = snapshot?.additionalServices.filter((row) => row.serviceDate === day) ?? [];
  // Full-width meds when Additional Services are all complete in Gingr (resolved meta only).
  const medicationsFocus = shouldUseMedicationsFocusLayout({
    hasResolved,
    servicesHealth: meta?.servicesHealth,
    servicesAllClear: Boolean(meta?.servicesAllClear && !error)
  });
  // Layout from resolved Additional Services only — avoids flash before first payload / last-good.
  const showDailyTeamReminders =
    hasResolved && !medicationsFocus && shouldShowDailyTeamRemindersForServices(serviceRows);
  const servicesPageSize = showDailyTeamReminders
    ? TL_SERVICES_PAGE_SIZE_WITH_REMINDERS
    : TL_SERVICES_PAGE_SIZE_EXPANDED;
  const servicePages = usePassiveServicePages(serviceRows, servicesPageSize, TL_SERVICES_PAGE_INTERVAL_MS);
  const servicesDense =
    (showDailyTeamReminders && serviceRows.length >= 4) ||
    (!showDailyTeamReminders && serviceRows.length >= 8);
  const medCard = resolveTlCardKind({
    phase,
    health: meta?.medicationsHealth,
    allClear: Boolean(meta?.medicationsAllClear && verifiedMedicationData),
    hasRows: medicationRows.length > 0 || lastKnownOverdue.length > 0 ||
      currentRows.some((row) => row.displayStatus !== "administered")
  });
  const serviceCard = resolveTlCardKind({
    phase,
    health: meta?.servicesHealth,
    allClear: Boolean(meta?.servicesAllClear && !error),
    hasRows: serviceRows.length > 0
  });
  const overdueCount = overdueRows.length;
  const todayRows = snapshot?.medications.filter((row) => row.serviceDate === day) ?? [];
  const completedRows = verifiedMedicationData ? todayRows.filter((row) =>
    row.administrationStatus === "administered" || row.administrationStatus === "owner_administered"
  ) : [];
  const exceptions: TlBoardMedicationRow[] = [...lastKnownOverdue, ...currentRows].flatMap((row) => {
    if (row.displayStatus === "administered") return [];
    if (row.displayStatus === "refused" || row.displayStatus === "partially_administered" ||
        row.displayStatus === "verification_required") return [row];
    return verifiedMedicationData ? [] : [{ ...row, displayStatus: "verification_required" }];
  });
  const activeKeys = new Set([...medicationRows, ...exceptions].map(medicationKey));
  const upcoming = verifiedMedicationData ? todayRows.filter((row) =>
    !activeKeys.has(medicationKey(row)) && row.administrationStatus === "not_administered"
  ) : [];

  async function requestSync() {
    if (manualSync) return;
    setManualSync(true);
    try {
      const response = await fetch("/api/boards/tl-alerts-reminders", {
        method: "POST", cache: "no-store", signal: AbortSignal.timeout(58_000)
      });
      if (!response.ok) throw new Error("Sync unavailable.");
      await loadRef.current();
    } catch {
      setError("Unable to start synchronization. Check Gingr directly.");
    } finally {
      setManualSync(false);
    }
  }

  const retryLabel =
    retryInSec != null && (headerKind === "issue" || headerKind === "stale" || headerKind === "delayed")
      ? `Retrying in ${retryInSec} second${retryInSec === 1 ? "" : "s"}…`
      : null;

  return (
    <>
      <main className={`tl-board${medicationsFocus ? " tl-board--meds-focus" : ""}`}>
      <header className="tl-board__header">
        <div className="tl-board__brand">
          <div className="tl-board__logo-row">
            <Image
              src={FITDOG_LOGO}
              alt="Fitdog"
              width={168}
              height={40}
              className="tl-board__logo"
              priority
            />
            <p className="tl-board__eyebrow">DIGITAL WHITEBOARD</p>
          </div>
          <h1 className="tl-board__title">{title}</h1>
        </div>
        <TlBoardClock now={now} />
        <div className={`tl-board__sync ${syncClass}`}>
          <p className="tl-board__sync-label" role="status">{syncLabel}</p>
          <p className="tl-board__sync-meta">Last synced: {lastSync}</p>
          <p className="tl-board__sync-meta">Medication last successful sync: {formatSyncTime(medicationSync) ?? "Unavailable"}</p>
          <p className="tl-board__sync-meta">Feeding last successful sync: {formatSyncTime(feedingSync) ?? "Unavailable"}</p>
          <p className="tl-board__sync-meta">
            Period {periodText} · America/Los_Angeles
          </p>
          {snapshot?.canSync ? (
            <button type="button" onClick={() => void requestSync()} disabled={manualSync || meta?.synchronizing}>
              Sync now
            </button>
          ) : null}
          {retryLabel ? <p className="tl-board__sync-meta tl-board__sync-retry">{retryLabel}</p> : null}
        </div>
      </header>

      {meta && !meta.servicesCompletionStatusAvailable && serviceCard !== "checking" && serviceCard !== "error" ? (
        <p className="tl-board__api-note" role="status">
          Some additional service outcomes are unverified. Check their current status in Gingr.
        </p>
      ) : null}

      {meta && !meta.administrationStatusAvailable && medCard !== "checking" && medCard !== "error" ? (
        <p className="tl-board__api-note" role="status">
          Some medication outcomes are unverified. Check the Medication Report in Gingr directly.
        </p>
      ) : null}

      <section className="tl-panel tl-care-section" aria-label="Feeding responsibilities">
        <h3>Feeding responsibilities</h3>
        {verifiedFeedingData ? (
          feeding.rows.length ? (
            <ul>
              {feeding.rows.map((row) => (
                <li key={JSON.stringify([row.reservationId, row.animalId, row.scheduleId])}>
                  <strong>{row.dogName}</strong> · {row.period} · {row.statusLabel}
                </li>
              ))}
            </ul>
          ) : <p>No feeding responsibilities were returned for the checked-in boarding cohort.</p>
        ) : <p role="alert">FEEDING NOT SYNCHRONIZED — VERIFY IN GINGR</p>}
      </section>

      {hasResolved && !verifiedMedicationData ? (
        <p className="tl-board__stale" role="alert">Medication information is unavailable or stale. Verify medication responsibilities in Gingr.</p>
      ) : null}

      {headerKind === "stale" && lastSync ? (
        <p className="tl-board__stale" role="alert">
          Showing last synced data from {lastSync}
        </p>
      ) : null}

      {error && headerKind === "issue" ? <p className="tl-board__error">{error}</p> : null}

      {medicationsFocus && verifiedMedicationData && medCard !== "checking" && medCard !== "error" ? (
        <section className="tl-focus-banner" aria-label="Medication focus reminders">
          <div className="tl-focus-banner__head">
            <p className="tl-focus-banner__eyebrow">Additional Services · All Clear in Gingr</p>
            <h2 className="tl-focus-banner__title">
              Focus on medication{overdueCount > 0 ? ` · ${overdueCount} overdue` : ""}
            </h2>
            <p className="tl-focus-banner__lead">
              Record medication outcomes in Gingr. Confirm the current status in Gingr before acting.
            </p>
          </div>
          <ul className="tl-focus-banner__list">
            {TL_MEDICATIONS_FOCUS_REMINDERS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {summary ? (
            <div className="tl-focus-banner__stats" aria-label="Medication counts">
              <span>
                Due <strong>{summary.due}</strong>
              </span>
              <span>
                Remaining <strong>{summary.remaining}</strong>
              </span>
              <span className={overdueCount > 0 ? "tl-focus-banner__stat--overdue" : ""}>
                Verified overdue <strong>{overdueCount}</strong>
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      {!medicationsFocus && verifiedMedicationData && summary && medCard !== "checking" && medCard !== "error" ? (
        <section className="tl-board__stats" aria-label="Medication summary">
          <div className="tl-stat">
            <span className="tl-stat__label">Medications Due</span>
            <strong className="tl-stat__value">{summary.due}</strong>
          </div>
          <div className="tl-stat">
            <span className="tl-stat__label">Completed today</span>
            <strong className="tl-stat__value">{completedRows.length}</strong>
          </div>
          <div className="tl-stat">
            <span className="tl-stat__label">Remaining</span>
            <strong className="tl-stat__value">{summary.remaining}</strong>
          </div>
          <div className={`tl-stat ${overdueCount > 0 ? "tl-stat--overdue" : ""}`}>
            <span className="tl-stat__label">Verified overdue</span>
            <strong className="tl-stat__value">{overdueCount}</strong>
          </div>
        </section>
      ) : null}

      <section className={`tl-board__split${medicationsFocus ? " tl-board__split--meds-only" : ""}`}>
        <GingrStatusCard
          title="Medication Responsibilities"
          subtitle="Source: Gingr medication report. Verify missing or delayed status in Gingr."
          kind={medCard}
          lastSync={lastSync}
          retryLabel={retryLabel}
          errorNoun="medications"
          className={medicationsFocus ? "tl-panel--meds-focus" : undefined}
        >
          <CareRows title="Immediate Attention" rows={overdueRows} />
          <CareRows title="Due Now" rows={medicationRows.filter((row) => row.displayStatus !== "overdue")} />
          <CareRows title="Unresolved Exceptions" rows={exceptions} />
          <CareRows title="Upcoming Responsibilities" rows={upcoming.map((row) => ({
            ...row, displayStatus: "not_current_period", evaluatedPeriod: row.scheduleKind === "other_special"
              ? "pm" : row.scheduleKind, overdueSourcePeriod: null
          }))} />
          <CareRows title="Recently Completed" collapsible rows={completedRows.map((row) => ({
            ...row, displayStatus: "administered", evaluatedPeriod: row.scheduleKind === "other_special"
              ? "pm" : row.scheduleKind, overdueSourcePeriod: null
          }))} />
        </GingrStatusCard>

        {!medicationsFocus ? (
          <div
            className={`tl-board__stack${showDailyTeamReminders ? "" : " tl-board__stack--services-expanded"}`}
          >
            <GingrStatusCard
              title="Additional Services"
              subtitle="Only shows services not marked completed in Gingr."
              kind={serviceCard}
              lastSync={lastSync}
              retryLabel={retryLabel}
              errorNoun="additional services"
              className="tl-panel--services"
              allClearDetail={
                servicesSummary?.completed ? `${servicesSummary.completed} completed in Gingr today.` : undefined
              }
            >
              {serviceRows.length ? (
                <div className={`tl-table-wrap${serviceRows.length > servicesPageSize ? " tl-table-wrap--paged" : ""}`}>
                  {servicePages.pageCount > 1 ? (
                    <p className="tl-services-page" aria-live="polite">
                      {servicePages.start}–{servicePages.end} of {servicePages.total}
                    </p>
                  ) : null}
                  <table
                    className={`tl-table tl-table--services${servicesDense ? " tl-table--services-dense" : ""}`}
                  >
                    <thead>
                      <tr>
                        <th>Dog</th>
                        <th>Service</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {servicePages.pageItems.map((row) => (
                        <ServiceTableRow key={row.id} row={row} />
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </GingrStatusCard>

            {showDailyTeamReminders ? (
              <section className="tl-panel tl-panel--reminders" aria-label="Daily Team Reminders">
                <div className="tl-panel__head">
                  <h2 className="tl-panel__title">Daily Team Reminders</h2>
                  <p className="tl-panel__sub">Standing checklist for the Team Lead floor.</p>
                </div>
                <ul className="tl-team-reminders">
                  {TL_DAILY_TEAM_REMINDERS.map((item) => (
                    <li key={item} className="tl-team-reminders__item">
                      <span className="tl-team-reminders__mark" aria-hidden>
                        ✓
                      </span>
                      <span className="tl-team-reminders__text">{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </section>
      {snapshot?.canSync ? (
        <>
          <CareHistory exceptions />
          <CareHistory />
          {snapshot.feeding ? <CareHistory kind="feeding" exceptions /> : null}
          {snapshot.feeding ? <CareHistory kind="feeding" /> : null}
        </>
      ) : null}
      </main>
      <TlBoardPushTakeover />
    </>
  );
}

function medicationKey(row: TlGingrMedicationRecord) {
  return JSON.stringify([
    row.gingrAnimalId, row.gingrReservationId, row.gingrMedicationId, row.serviceDate, row.scheduleKind
  ]);
}

function CareHistory({ exceptions = false, kind = "medication" }: {
  exceptions?: boolean;
  kind?: "medication" | "feeding";
}) {
  const [rows, setRows] = useState<Array<TlGingrMedicationRecord | TlFeedingRecord> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  async function loadPage() {
    if (loading) return;
    setLoading(true);
    setError(false);
    try {
      const params = new URLSearchParams({
        offset: String(rows?.length ?? 0),
        exceptions: exceptions ? "1" : "0",
        kind
      });
      const response = await fetch("/api/boards/tl-alerts-reminders/history?" + params, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) throw new Error("Care history unavailable.");
      const result = await response.json() as { rows: Array<TlGingrMedicationRecord | TlFeedingRecord> };
      setHasMore(result.rows.length === 50);
      setRows((previous) => [...(previous ?? []), ...result.rows]);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="tl-panel tl-care-section" onToggle={(event) => {
      if (event.currentTarget.open && rows === null && !error) void loadPage();
    }}>
      <summary>
        {kind === "feeding"
          ? exceptions ? "Management Review · Historical Feeding Exceptions" : "Historical Feeding Records"
          : exceptions ? "Management Review · Historical Medication Exceptions" : "Historical Medication Records"}
      </summary>
      {exceptions ? <p className="tl-panel__sub">Verify unresolved historical outcomes in Gingr.</p> : null}
      {error ? <p role="alert">Care history is unavailable.</p> : null}
      {rows?.length === 0 ? <p>No records found.</p> : null}
      {rows?.length ? (
        <ul>
          {rows.map((row, index) => "scheduleId" in row ? (
            <li key={JSON.stringify([row.reservationId, row.animalId, row.scheduleId, row.serviceDate, index])}>
              <strong>{row.dogName}</strong> · {row.serviceDate} · {row.period}
              {" · "}{row.statusLabel || row.outcome.replaceAll("_", " ")}
            </li>
          ) : (
            <li key={medicationKey(row) + ":" + index}>
              <strong>{row.dogName}</strong> · {row.medicationName} · {row.serviceDate} · {row.gingrScheduleLabel}
              {" · "}{row.gingrReportStatusLabel || row.administrationStatus.replaceAll("_", " ")}
            </li>
          ))}
        </ul>
      ) : null}
      {loading ? <p role="status">Loading care history…</p> : null}
      {hasMore || error ? (
        <button type="button" disabled={loading} onClick={() => void loadPage()}>
          {error ? "Retry" : "Load more"}
        </button>
      ) : null}
    </details>
  );
}

function CareRows({ title, rows, collapsible }: {
  title: string;
  rows: TlBoardMedicationRow[];
  collapsible?: boolean;
}) {
  if (!rows.length) return null;
  const table = (
    <div className="tl-table-wrap">
      <table className="tl-table">
        <thead>
          <tr>
            <th>Dog</th><th>Lodging</th><th>Schedule</th><th>Medication</th>
            <th>Dosage</th><th>Instructions / Notes</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => <MedicationTableRow key={medicationKey(row)} row={row} />)}
        </tbody>
      </table>
    </div>
  );
  return collapsible ? (
    <details className="tl-care-section"><summary>{title} ({rows.length})</summary>{table}</details>
  ) : (
    <section className="tl-care-section"><h3>{title} ({rows.length})</h3>{table}</section>
  );
}

function GingrStatusCard({
  title,
  subtitle,
  kind,
  lastSync,
  retryLabel,
  errorNoun,
  errorDetail,
  allClearText,
  allClearDetail,
  className,
  children
}: {
  title: string;
  subtitle: string;
  kind: TlCardKind;
  lastSync: string | null;
  retryLabel: string | null;
  errorNoun: string;
  errorDetail?: string;
  allClearText?: string;
  allClearDetail?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`tl-panel${className ? ` ${className}` : ""}`}>
      <div className="tl-panel__head">
        <h2 className="tl-panel__title">{title}</h2>
        <p className="tl-panel__sub">{subtitle}</p>
      </div>
      {kind === "checking" ? (
        <div className="tl-card-state tl-card-state--checking" role="status">
          <div className="tl-skeleton" aria-hidden />
          <p className="tl-card-state__title">Checking Gingr…</p>
          <p>Medication and service status is not confirmed yet.</p>
        </div>
      ) : null}
      {kind === "error" ? (
        <div className="tl-card-state tl-card-state--error" role="alert">
          <p className="tl-card-state__title">⚠ Unable to verify {errorNoun}</p>
          <p>{errorDetail ?? "Gingr is temporarily unavailable."}</p>
          <p>Last successful sync: {lastSync || "—"}</p>
          {retryLabel ? <p className="tl-card-state__retry">{retryLabel}</p> : null}
        </div>
      ) : null}
      {kind === "all_clear" ? (
        <div className="tl-all-clear">
          <p className="tl-all-clear__title">✓ All Clear</p>
          <p>
            {allClearText ??
              (errorNoun === "medications"
                ? "No medications currently due."
                : "No additional services need completion.")}
          </p>
          {allClearDetail ? <p className="tl-panel__sub">{allClearDetail}</p> : null}
        </div>
      ) : null}
      {kind === "stale" || kind === "rows" || kind === "all_clear" ? (
        <>
          {kind === "stale" && lastSync ? (
            <p className="tl-card-state__stale-note">Showing last synced data from {lastSync}</p>
          ) : null}
          {children}
        </>
      ) : null}
      {kind === "stale" && !children ? (
        <div className="tl-card-state tl-card-state--stale" role="status">
          <p className="tl-card-state__title">Showing last synced data{lastSync ? ` from ${lastSync}` : ""}</p>
          <p>Gingr has not confirmed the current {errorNoun} list.</p>
        </div>
      ) : null}
    </div>
  );
}

export function TlAlertsRemindersBoard() {
  return (
    <DisplayClosedHoursGate>
      <CastKeeperProvider displayType="tl_alerts_reminders" route="/boards/tl-alerts-reminders" enabled allowStaleReload={false}>
        <BoardInner />
      </CastKeeperProvider>
    </DisplayClosedHoursGate>
  );
}
