import { buildMyShiftCarePanels } from "@/lib/ops-command-center/my-shift-care";
import { myShiftQuickActionsForUser } from "@/lib/ops-command-center/my-shift-quick-actions";
import type { OpsCommandCenterSnapshot } from "@/lib/ops-command-center/snapshot-types";

/** True when the payload is the timeout/empty fallback — not trustworthy live ops counts. */
export function myShiftSnapshotLooksIncomplete(snapshot: OpsCommandCenterSnapshot): boolean {
  if (snapshot.pending) return true;
  if (!snapshot.stale) return false;
  const pulse = snapshot.facilityPulse;
  const zeroPulse =
    (pulse?.dogsToday ?? 0) === 0 &&
    (pulse?.boardingStays ?? 0) === 0 &&
    (pulse?.taxiRuns ?? 0) === 0;
  return snapshot.liveFloor == null && zeroPulse && snapshot.carePanels?.allergies?.source === "unavailable";
}
import { pacificTodayKey } from "@/lib/user-interactions/pacific";

const ROLE_GREETING_BLOCKLIST = new Set(
  [
    "Super Admin",
    "Admin",
    "Management",
    "Front Desk - Coordinator",
    "Team Lead",
    "Groomer",
    "Dog Handler",
    "Trainer",
    "Driver/Hiker",
    "Overnight",
    "Maintenance",
    "Staff",
    "Marketing Account",
    "Viewer",
    "Super",
    "Front",
    "Team",
    "Dog",
    "Driver",
    "Marketing"
  ].map((value) => value.toLowerCase())
);

function greetingNameFromEmail(email?: string | null, displayName?: string | null) {
  const trimmed = displayName?.trim();
  if (trimmed) {
    const first = trimmed.split(/\s+/)[0] ?? "";
    const looksLikeRole =
      ROLE_GREETING_BLOCKLIST.has(trimmed.toLowerCase()) || ROLE_GREETING_BLOCKLIST.has(first.toLowerCase());
    if (!looksLikeRole) return first;
  }
  const local = email?.split("@")[0] || "Team";
  const fromEmail = local
    .replace(/[._]+/g, " ")
    .trim()
    .split(/\s+/)[0];
  if (!fromEmail) return "Team";
  return fromEmail.charAt(0).toUpperCase() + fromEmail.slice(1);
}

function toolsForRole(roleKey: string): Array<{ tab: string; label: string }> {
  switch (roleKey) {
    case "front_desk_coordinator":
      return [
        { tab: "crossover_communication", label: "Team Log" },
        { tab: "owner_follow_up", label: "Owner Follow-Ups" },
        { tab: "grooming_push", label: "Grooming Ready" },
        { tab: "vip_auto_book", label: "VIP / Directory" }
      ];
    case "team_leader":
      return [
        { tab: "walks_board", label: "Walks / Yard" },
        { tab: "push_notices", label: "Push Alerts" },
        { tab: "active_issues", label: "Active Issues" }
      ];
    case "groomer":
      return [
        { tab: "grooming_push", label: "Grooming Workflow" },
        { tab: "media_library", label: "Media" },
        { tab: "crossover_communication", label: "Team Log" }
      ];
    case "trainer":
      return [
        { tab: "trainer_push", label: "Trainer Push" },
        { tab: "package_commissions", label: "Sessions / Commissions" },
        { tab: "crossover_communication", label: "Team Log" }
      ];
    case "driver":
    case "hiker":
      return [
        { tab: "route_generator", label: "Routes" },
        { tab: "walks_board", label: "Walks" },
        { tab: "checklist", label: "Checklist" }
      ];
    case "daycare":
      return [
        { tab: "walks_board", label: "Walks" },
        { tab: "checklist", label: "Checklist" }
      ];
    case "overnight":
      return [
        { tab: "crossover_communication", label: "Team Log" },
        { tab: "walks_board", label: "Overnight Checks" },
        { tab: "notifications", label: "Notifications" }
      ];
    default:
      return [
        { tab: "ops_command_center", label: "Live Ops" },
        { tab: "ms_hub", label: "Support Hub" },
        { tab: "overview", label: "Overview" },
        { tab: "walks_board", label: "Walks" }
      ];
  }
}

export function emptyOpsCommandCenterSnapshot(input: {
  email?: string | null;
  displayName?: string | null;
  roleKey: string;
  roleLabel: string;
}): OpsCommandCenterSnapshot {
  return {
    greetingName: greetingNameFromEmail(input.email, input.displayName),
    roleKey: input.roleKey,
    roleLabel: input.roleLabel,
    generatedAt: new Date().toISOString(),
    shiftSummary: {
      dogsCheckingOut: 0,
      dogsArriving: 0,
      openWork: 0,
      criticalAlerts: 0,
      ownerFollowUps: 0,
      dogsOnFloor: 0,
      tasksDue: 0,
      dogsOnsite: 0
    },
    liveCounts: {},
    boardCounts: { checkingIn: 0, checkingOut: 0, onsiteEstimate: 0 },
    boardLanes: { arriving: [], leaving: [] },
    needsAttention: [],
    myTasks: [],
    openWork: [],
    alertFeed: [],
    notifications: [],
    recentEvents: [],
    gingrHealth: {
      status: "healthy",
      label: "Gingr ● Checking…",
      detail: ""
    },
    staffOpsHealth: {
      status: "ok",
      detail: null
    },
    tools: toolsForRole(input.roleKey),
    homeDepartment: null,
    departmentHandoff: { department: null, previousName: null, shiftNotes: [], assignOptions: [] },
    facilityPulse: { dogsOnSite: 0, dogsToday: 0, boardingStays: 0, taxiRuns: 0, classesToday: 0, groomingAppts: 0 },
    teamOnShift: [],
    teamOnShiftBusinessDate: pacificTodayKey(),
    viewerShiftLogin: { businessDate: pacificTodayKey(), firstLoginAt: null },
    liveFloor: null,
    carePanels: buildMyShiftCarePanels({ tlBoard: null, liveFloor: null }),
    quickActions: myShiftQuickActionsForUser(null, input.roleKey),
    stale: false,
    pending: true
  };
}