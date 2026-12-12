import type { OpsWorkItem } from "@/lib/ops-command-center/adapters/staff-ops-feed";
import type { OpsEvent, OpsNotification, OpsTask } from "@/lib/ops-command-center/types";
import type { BoardLaneDog } from "@/lib/ops-command-center/adapters/staff-ops-feed";
import type { TeamLeadShiftNote } from "@/lib/ops-command-center/team-lead-shift";
import type { GingrAdditionalService } from "@/lib/ops-command-center/groomer-additional-services";
import type { LiveFloor } from "@/lib/ops-command-center/live-floor";
import type { MyShiftCarePanels } from "@/lib/ops-command-center/my-shift-care";
import type { MyShiftQuickAction } from "@/lib/ops-command-center/my-shift-quick-actions";
import type { TeamMemberCard } from "@/lib/ops-command-center/command-dashboard";

export type NeedsAttentionItem = {
  id: string;
  kind: OpsWorkItem["kind"];
  severity: "critical" | "high" | "attention" | "informational";
  title: string;
  detail: string | null;
  hrefTab: string | null;
  dogName?: string | null;
  actions: Array<"clear" | "hide" | "archive" | "in_progress" | "resolved" | "delete">;
};

export type OpsCommandCenterSnapshot = {
  greetingName: string;
  roleKey: string;
  roleLabel: string;
  generatedAt: string;
  shiftSummary: {
    dogsCheckingOut: number;
    dogsArriving: number;
    openWork: number;
    criticalAlerts: number;
    ownerFollowUps: number;
    dogsOnFloor: number;
    tasksDue: number;
    dogsOnsite: number;
  };
  liveCounts: Record<string, number>;
  boardCounts: {
    checkingIn: number;
    checkingOut: number;
    onsiteEstimate: number;
  };
  boardLanes: {
    arriving: BoardLaneDog[];
    leaving: BoardLaneDog[];
  };
  needsAttention: NeedsAttentionItem[];
  myTasks: OpsTask[];
  openWork: OpsWorkItem[];
  alertFeed: OpsWorkItem[];
  notifications: OpsNotification[];
  recentEvents: OpsEvent[];
  gingrHealth: {
    status: "healthy" | "degraded" | "offline" | "unknown";
    label: string;
    detail: string | null;
  };
  staffOpsHealth: {
    status: "ok" | "degraded" | "error";
    detail: string | null;
  };
  stale?: boolean;
  pending?: boolean;
  tools: Array<{ tab: string; label: string }>;
  homeDepartment: string | null;
  departmentHandoff: {
    department: string | null;
    previousName: string | null;
    shiftNotes: TeamLeadShiftNote[];
    assignOptions: string[];
  };
  teamLeadView?: {
    enabled: boolean;
    previousLeadName: string | null;
    shiftNotes: TeamLeadShiftNote[];
  };
  coordinatorView?: {
    enabled: boolean;
    previousName: string | null;
    shiftNotes: TeamLeadShiftNote[];
  };
  groomerView?: {
    enabled: boolean;
    serviceDate: string | null;
    additionalServices: GingrAdditionalService[];
  };
  facilityPulse: {
    /** Checked-in dogs on the floor right now (live Gingr floor sync). */
    dogsOnSite: number;
    /** Arrivals + on-site + departed today (facility throughput, not the Dogs Onsite KPI). */
    dogsToday: number;
    boardingStays: number;
    taxiRuns: number;
    classesToday: number;
    groomingAppts: number;
  };
  teamOnShift: TeamMemberCard[];
  teamOnShiftBusinessDate?: string;
  viewerShiftLogin?: {
    businessDate: string;
    firstLoginAt: string | null;
  };
  liveFloor: LiveFloor | null;
  carePanels: MyShiftCarePanels;
  quickActions: MyShiftQuickAction[];
};