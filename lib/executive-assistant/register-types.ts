export type RegisterLifecycle = "new" | "updated" | "resolved" | "carried" | "outage";

export type RegisterRow = {
  id: string;
  source: string;
  sourceId: string;
  lifecycle: RegisterLifecycle;
  status: string;
  title: string;
  summary: string;
  createdAt: string | null;
  updatedAt: string | null;
  resolvedAt: string | null;
  priority: string | null;
  deepLink: string;
};

export type SourceFreshness = {
  source: string;
  ok: boolean;
  error: string | null;
  loadedAt: string;
  rowCount: number | null;
};

export type ModuleFreshnessView = {
  module: string;
  lastEventAt: string | null;
  openCount: number | null;
  staleWarning: string | null;
  loadError: string | null;
};

export type OperationalRegister = {
  generatedAt: string;
  sinceIso: string | null;
  rows: RegisterRow[];
  freshness: SourceFreshness[];
  moduleFreshness: ModuleFreshnessView[];
  outages: string[];
  summary: {
    openTeamLog: number;
    openSupport: number;
    openIssues: number;
    openFollowUps: number;
    activeNotices: number;
    openFitdogAlerts: number;
  };
  missingExpectations: string[];
  nextBriefingSlots: Array<{ slot: string; pacificDate: string; label: string }>;
  lastBriefingAt: string | null;
};