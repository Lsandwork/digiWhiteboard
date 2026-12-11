import type { AdminUserRole } from "@/lib/admin/users";
import { deleteAdminUser, deleteAdminUserByEmail, isAdminUserUuid } from "@/lib/admin/users";
import { displayActorLabel, buildActorNameLookup } from "@/lib/admin/actor-display";
import {
  loadAdminSettingsJsonKey,
  saveAdminSettingsJsonKey,
  saveAdminSettingsJsonKeyIfRevision
} from "@/lib/admin/settings-json-store";
import {
  canDeleteFrontDeskLogEntry,
  isAssessmentDogLog,
  isPacificToday,
  priorityRank,
  shouldAlertManagement,
  shiftLogDetails
} from "@/lib/staff/front-desk-log";
import { capRecordsPreservingOpen } from "@/lib/user-interactions/unified";
import { isStaffOpsStatusOpen } from "@/lib/user-interactions/lifecycle";
import { assertResolutionNoteIfRequired } from "@/lib/user-interactions/resolution-validation";
import {
  StaffOpsAtomicSaveUnavailableError,
  StaffOpsAuthorizationError,
  StaffOpsConflictError
} from "@/lib/user-interactions/staff-ops-auth";
import { deriveLegacyCrossoverFields, legacyFieldValuesFromMessage, resolveCrossoverMessage } from "@/lib/staff/crossover-templates";
import {
  directoryLoginChangeError,
  directoryLoginDeleteError,
  syncStaffDirectoryLoginAccount,
  type DirectoryLoginActor
} from "@/lib/staff/directory-login";
import { listAdminUsers } from "@/lib/admin/users";
import {
  applyStaffDirectoryReconciliation as applyReconciliationToDirectory,
  assertStaffDirectoryIntegrity,
  buildStaffDirectoryReconciliationReport,
  normalizeDirectoryEmail,
  STAFF_DIRECTORY_DEPARTMENTS,
  validateStaffDirectoryFields,
  type DirectoryAccountInput,
  type StaffDirectoryReconciliationReport
} from "@/lib/staff/directory-reconciliation";
import {
  clearInboxNotificationsKeepingAssigned,
  dispatchStaffOpsNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  appendStaffEmailNotification,
  sessionCanAccessNotification,
  type StaffNotification,
  type StaffOpsNotificationEvent
} from "@/lib/staff/notifications";
import { persistExecutiveEventEmail } from "@/lib/executive-assistant/events";
import {
  isCriticalOrUrgentStaffNote,
  findSuperAdminSmsKeyword,
  staffContentNeedsSuperAdminSms,
  sendSuperAdminSmsAlertFireAndForget
} from "@/lib/staff/super-admin-sms";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export type StaffOpsPriority = "Low" | "Normal" | "Medium" | "High" | "Urgent" | "Critical";
export type StaffOpsStatus =
  | "Open"
  | "In Progress"
  | "Waiting on Owner"
  | "Waiting on Staff"
  | "Needs Management Review"
  | "Scheduled"
  | "Completed"
  | "Resolved"
  | "Check Out"
  | "Archived"
  | "Active"
  | "Pending Review";
export type IssueCategory =
  | "Lost Belongings"
  | "Facility Issue"
  | "Staff Issue"
  | "Owner Issue"
  | "Dog Issue"
  | "Medical / Health"
  | "Route / Transport"
  | "Grooming"
  | "Daycare"
  | "General";
export type IssueSource = "Front Desk" | "Team Log" | "Crossover Communication" | "Owner Follow Up" | "Push Notice" | "Manual" | "Other";

export type CrossoverMessage = {
  id: string;
  subject: string;
  message: string;
  details?: string | null;
  log_type?: string | null;
  from_department: string;
  to_department: string;
  priority: StaffOpsPriority;
  status: StaffOpsStatus;
  related_dog_name: string | null;
  related_owner_name: string | null;
  related_route: string | null;
  traffic_weather_issue: string | null;
  template_title: string | null;
  template_id?: string | null;
  template_field_values: Record<string, string> | null;
  created_by: string | null;
  submitted_by?: string | null;
  assigned_to: string | null;
  assigned_team?: string | null;
  reported_to: string | null;
  department_area?: string | null;
  due_at?: string | null;
  reminder_at?: string | null;
  needs_management_review?: boolean;
  linked_owner_follow_up_id?: string | null;
  linked_active_issue_id?: string | null;
  management_alerted_at?: string | null;
  urgent: boolean;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  archived_at?: string | null;
  /** Visible to every staff role that can open Front Desk / Archived Log. */
  resolution_notes?: string | null;
};

export type CrossoverReply = {
  id: string;
  crossover_message_id: string;
  message: string;
  update_type?: string | null;
  created_by: string | null;
  created_at: string;
};

export type OwnerFollowUp = {
  id: string;
  subject: string;
  owner_name: string;
  dog_name: string | null;
  logged_by: string | null;
  assigned_to: string | null;
  department: string | null;
  priority: StaffOpsPriority;
  due_date: string | null;
  status: StaffOpsStatus;
  follow_up_notes: string | null;
  /** Visible to every staff role that can open Owner Follow Up. */
  resolution_notes?: string | null;
  source: string;
  source_id: string | null;
  urgent: boolean;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export type ActiveIssue = {
  id: string;
  title: string;
  category: IssueCategory;
  source: IssueSource;
  source_id: string | null;
  source_table: string | null;
  reported_by: string | null;
  assigned_to: string | null;
  priority: StaffOpsPriority;
  reported_at: string;
  due_at: string | null;
  status: StaffOpsStatus;
  notes: string | null;
  resolution_notes: string | null;
  related_owner_name: string | null;
  related_dog_name: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export type StaffActivityLog = {
  id: string;
  activity_type: string;
  title: string;
  description: string | null;
  source_table: string | null;
  source_id: string | null;
  created_by: string | null;
  created_at: string;
};

export type StaffDirectoryMember = {
  id: string;
  name: string;
  role: string | null;
  department: string;
  email: string | null;
  phone: string | null;
  status: "Active" | "Inactive";
  notes: string | null;
  checklist_items?: string[] | null;
  admin_user_id: string | null;
  dashboard_role: AdminUserRole | null;
  created_at: string;
  updated_at: string;
};

export type StaffOpsState = {
  crossover_messages: CrossoverMessage[];
  crossover_message_replies: CrossoverReply[];
  owner_follow_ups: OwnerFollowUp[];
  active_issues: ActiveIssue[];
  activity_logs: StaffActivityLog[];
  staff_directory: StaffDirectoryMember[];
  notifications: StaffNotification[];
  /** Optimistic concurrency token — incremented on each successful save. */
  _revision?: number;
};

export type StaffOpsEntity = "crossover" | "follow_up" | "issue";

export type StaffOpsPayload = StaffOpsState & {
  currentUser: { email: string | null; adminUserId: string | null; role: string | null };
};

const SETTINGS_STORE_KEY = "staff_admin_ops";
const ACTIVITY_LOG_ACTION = "staff_admin_ops_state";
const ACTIVITY_LOG_SOURCE = "staff_admin_ops";
const MAX_TEXT = 1200;
/** Keep recent Team Log rows only — unbounded history bloats the shared settings blob. */
const MAX_CROSSOVER_MESSAGES = 500;
const MAX_OWNER_FOLLOW_UPS = 500;
const MAX_ACTIVE_ISSUES = 500;
const MAX_NOTIFICATIONS = 150;
const STAFF_OPS_SAVE_RETRIES = 5;

export type MutateStaffOpsOptions = {
  /** When set, reject immediately if server revision differs (User Interactions optimistic lock). */
  expectedRevision?: number | null;
};

export type StaffOpsWriteOptions = MutateStaffOpsOptions;

export const STAFF_DEPARTMENTS = STAFF_DIRECTORY_DEPARTMENTS;

export const FRONT_DESK_DEPARTMENT = "Front Desk";
export const TEAM_LEAD_DEPARTMENT = "Team Lead";

export function departmentForDashboardRole(role?: AdminUserRole | null) {
  if (role === "team_leader") return TEAM_LEAD_DEPARTMENT;
  if (role === "front_desk_coordinator") return FRONT_DESK_DEPARTMENT;
  if (role === "groomer") return "Grooming";
  if (role === "trainer") return "Training";
  if (role === "daycare") return "Daycare";
  if (role === "driver") return "Transportation";
  if (role === "hiker") return "Hikers";
  if (role === "overnight") return "Overnight";
  if (role === "marketing") return "Marketing";
  return null;
}

export const STAFF_MEMBERS = [
  "Front Desk Team",
  "Management Team",
  "Brian",
  "Amanda",
  "Bernard",
  "Halle",
  "Lonnie",
  "Michael",
  "Rebecca"
] as const;

export const DEFAULT_STAFF_DIRECTORY: StaffDirectoryMember[] = STAFF_MEMBERS.map((name, index) => ({
  id: `default-staff-${index + 1}`,
  name,
  role: name.includes("Team") ? "Team" : "Staff Member",
  department: name === "Management Team" ? "Management" : "Front Desk",
  email: null,
  phone: null,
  status: "Active",
  notes: null,
  checklist_items: null,
  admin_user_id: null,
  dashboard_role: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z"
}));

export const CROSSOVER_TEMPLATES = [
  {
    title: "Route Running Late",
    message:
      "Heads up — [Route/Handler] is about [X] min behind because of [traffic/weather/issue]. Pickups done: [list or none]. Still out: [list]. Yard + front desk — adjust timing and flag any owners we might cut close on."
  },
  {
    title: "Dog Needs Extra Eyes",
    message:
      "[Dog] had a [tense/rough/overstimulated] moment on yard at [time]. Trigger was [what happened]. Best approach: [handling tip]. Next team — reply once you've got eyes on them so we're not duplicating effort."
  },
  {
    title: "Pickup or Drop-off Change",
    message:
      "Schedule change for [dog/owner]: pickup now [new time], was [old time]. Drop-off to [department]. Front desk — confirm with owner if we haven't already. Transport — update the route sheet before wheels up."
  },
  {
    title: "Health Watch",
    message:
      "Flagging [dog] for the shift: [symptom/behavior] noticed at [time]. Owner [aware / not called yet]. Not an emergency unless [X]. Whoever has them next — log it and keep watching. Tag management if it gets worse."
  },
  {
    title: "Shift Handoff",
    message:
      "Passing to [department]: [what happened / what's still open]. Action needed from [who] before [time]. If this sits longer than [X], escalate here — don't let it drift."
  },
  {
    title: "Yard or Facility Issue",
    message:
      "[Area/gate/equipment] is [down/needs attention] — use [workaround] until fixed. Dogs should stay out of [area] for now. Maintenance [notified / needs a ping]. Reply when it's cleared so the next shift isn't guessing."
  },
  {
    title: "Coverage Gap Today",
    message:
      "[Name/role] is out — [department] is short until [time]. [Who] is covering. If you're slammed, post here and tag management. Let's split the load instead of everyone silently absorbing it."
  },
  {
    title: "Owner Called — Needs Follow-up",
    message:
      "[Owner] called about [issue] for [dog]. They want [callback/update] by [time]. Who's taking this? Reply when it's handled so front desk can close the loop with the owner."
  },
  {
    title: "Route Back — Dogs Incoming",
    message:
      "[Route/Handler] is [X] min out with [dog list]. [Department] — start staging space and any meds/gear they need on arrival. Flag conflicts early so we're not scrambling at the gate."
  },
  {
    title: "Good Catch — Pass It On",
    message:
      "Worth sharing with [department]: [what you noticed / what worked]. Helps the next handler stay consistent on [dog/owner/process]. Quick read, no action needed unless you see the same thing."
  }
] as const;

export const ISSUE_CATEGORIES: IssueCategory[] = [
  "Lost Belongings",
  "Facility Issue",
  "Staff Issue",
  "Owner Issue",
  "Dog Issue",
  "Medical / Health",
  "Route / Transport",
  "Grooming",
  "Daycare",
  "General"
];

export const ISSUE_SOURCES: IssueSource[] = ["Front Desk", "Team Log", "Crossover Communication", "Owner Follow Up", "Push Notice", "Manual", "Other"];
export const STAFF_PRIORITIES: StaffOpsPriority[] = ["Low", "Normal", "Medium", "High", "Urgent", "Critical"];
export const STAFF_STATUSES: StaffOpsStatus[] = [
  "Open",
  "In Progress",
  "Waiting on Owner",
  "Waiting on Staff",
  "Needs Management Review",
  "Scheduled",
  "Completed",
  "Resolved",
  "Check Out",
  "Archived",
  "Active",
  "Pending Review"
];

function emptyState(): StaffOpsState {
  return {
    crossover_messages: [],
    crossover_message_replies: [],
    owner_follow_ups: [],
    active_issues: [],
    activity_logs: [],
    staff_directory: DEFAULT_STAFF_DIRECTORY,
    notifications: []
  };
}

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `staff-ops-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function cleanString(value: unknown, fallback = "") {
  return String(value ?? fallback).trim().slice(0, MAX_TEXT);
}

function optionalString(value: unknown) {
  const cleaned = cleanString(value);
  return cleaned || null;
}

function normalizeChecklistItems(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value
    .map((item) => cleanString(item))
    .filter(Boolean)
    .slice(0, 50);
  return items.length ? items : null;
}

function normalizeStaffDirectoryMember(member: StaffDirectoryMember): StaffDirectoryMember {
  return {
    ...member,
    checklist_items: normalizeChecklistItems(member.checklist_items)
  };
}

function normalizePriority(value: unknown): StaffOpsPriority {
  return STAFF_PRIORITIES.includes(value as StaffOpsPriority) ? (value as StaffOpsPriority) : "Normal";
}

function normalizeStatus(value: unknown, fallback: StaffOpsStatus): StaffOpsStatus {
  return STAFF_STATUSES.includes(value as StaffOpsStatus) ? (value as StaffOpsStatus) : fallback;
}

function normalizeCategory(value: unknown): IssueCategory {
  return ISSUE_CATEGORIES.includes(value as IssueCategory) ? (value as IssueCategory) : "General";
}

function normalizeSource(value: unknown): IssueSource {
  // Legacy Active Issues used "Front Desk Log" before the Team Log rename.
  if (value === "Front Desk Log") return "Team Log";
  return ISSUE_SOURCES.includes(value as IssueSource) ? (value as IssueSource) : "Manual";
}

function normalizeDate(value: unknown) {
  if (!value) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function isUrgent(priority: StaffOpsPriority, urgent?: boolean, needsReview?: boolean) {
  return shouldAlertManagement(priority, urgent, needsReview);
}

function isMissingRelation(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205" || Boolean(error?.message?.includes("schema cache"));
}

function sortNewest<T extends { created_at: string }>(items: T[]) {
  return [...items].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function parseState(value: unknown): StaffOpsState {
  if (!value || typeof value !== "object") return emptyState();
  const state = value as Partial<StaffOpsState>;
  const directory = Array.isArray(state.staff_directory) ? state.staff_directory : DEFAULT_STAFF_DIRECTORY;
  return {
    crossover_messages: capRecordsPreservingOpen(
      sortNewest(Array.isArray(state.crossover_messages) ? state.crossover_messages : []),
      MAX_CROSSOVER_MESSAGES,
      isStaffOpsStatusOpen
    ),
    crossover_message_replies: sortNewest(Array.isArray(state.crossover_message_replies) ? state.crossover_message_replies : []),
    owner_follow_ups: capRecordsPreservingOpen(
      sortNewest(Array.isArray(state.owner_follow_ups) ? state.owner_follow_ups : []),
      MAX_OWNER_FOLLOW_UPS,
      isStaffOpsStatusOpen
    ),
    active_issues: capRecordsPreservingOpen(
      sortNewest(Array.isArray(state.active_issues) ? state.active_issues : []),
      MAX_ACTIVE_ISSUES,
      isStaffOpsStatusOpen
    ),
    activity_logs: sortNewest(Array.isArray(state.activity_logs) ? state.activity_logs : []).slice(0, 100),
    staff_directory: directory.map(normalizeStaffDirectoryMember),
    notifications: sortNewest(Array.isArray(state.notifications) ? state.notifications : []).slice(0, MAX_NOTIFICATIONS),
    _revision: typeof state._revision === "number" && Number.isFinite(state._revision) ? state._revision : 0
  };
}

/** Exported for tests: missing staff_directory -> seed default; explicit [] stays []. */
export function parseStaffOpsState(value: unknown): StaffOpsState {
  return parseState(value);
}

async function loadStateFromAdminSettings(supabase: SupabaseClient) {
  const loaded = await loadAdminSettingsJsonKey(supabase, SETTINGS_STORE_KEY, parseState, emptyState());
  if (loaded === null) return null;
  return loaded;
}

async function saveStateToAdminSettings(
  supabase: SupabaseClient,
  state: StaffOpsState,
  expectedRevision?: number
): Promise<"ok" | "conflict" | "miss"> {
  const payload = parseState(state);
  if (expectedRevision !== undefined) {
    const cas = await saveAdminSettingsJsonKeyIfRevision(supabase, SETTINGS_STORE_KEY, payload, expectedRevision);
    if (cas === false) return "conflict";
    if (cas === true) return "ok";
    // Migration 076 not applied (or RPC unreachable) — do not fall back to non-atomic patch.
    throw new StaffOpsAtomicSaveUnavailableError();
  }
  if (await saveAdminSettingsJsonKey(supabase, SETTINGS_STORE_KEY, payload)) return "ok";
  return "miss";
}

async function loadStateFromActivityLog(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("board_activity_log")
    .select("details")
    .eq("action", ACTIVITY_LOG_ACTION)
    .eq("source", ACTIVITY_LOG_SOURCE)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingRelation(error)) return null;
    throw error;
  }
  return parseState(data?.details);
}

async function saveStateToActivityLog(supabase: SupabaseClient, state: StaffOpsState) {
  const { error } = await supabase.from("board_activity_log").insert({
    action: ACTIVITY_LOG_ACTION,
    source: ACTIVITY_LOG_SOURCE,
    details: parseState(state)
  });
  if (error) {
    if (isMissingRelation(error)) return false;
    throw error;
  }
  return true;
}

async function loadState(supabase: SupabaseClient) {
  return (await loadStateFromAdminSettings(supabase))
    ?? (await loadStateFromActivityLog(supabase))
    ?? emptyState();
}

/** Load → mutate → save with revision check (retries on concurrent writers). */
async function mutateStaffOpsState(
  supabase: SupabaseClient,
  mutator: (state: StaffOpsState) => StaffOpsState,
  options?: MutateStaffOpsOptions
): Promise<StaffOpsState> {
  let clientRevisionChecked = false;
  for (let attempt = 0; attempt < STAFF_OPS_SAVE_RETRIES; attempt++) {
    const state = await loadState(supabase);
    if (!clientRevisionChecked && options?.expectedRevision != null) {
      clientRevisionChecked = true;
      if ((state._revision ?? 0) !== options.expectedRevision) {
        throw new StaffOpsConflictError();
      }
    }
    const revision = state._revision ?? 0;
    const next = mutator(state);
    // Validation boundary: a malformed/missing directory must never be persisted over saved data.
    assertStaffDirectoryIntegrity(next.staff_directory);
    next._revision = revision + 1;
    const fresh = await loadState(supabase);
    if ((fresh._revision ?? 0) !== revision) {
      if (attempt === STAFF_OPS_SAVE_RETRIES - 1) throw new StaffOpsConflictError();
      continue;
    }
    const saved = await saveStateToAdminSettings(supabase, next, revision);
    if (saved === "conflict") {
      if (attempt === STAFF_OPS_SAVE_RETRIES - 1) throw new StaffOpsConflictError();
      continue;
    }
    if (saved === "ok") return next;
    if (await saveStateToActivityLog(supabase, next)) return next;
    throw new Error("Staff admin storage is not available.");
  }
  throw new StaffOpsConflictError();
}

export const STAFF_OPS_LIST_MESSAGE_LIMIT = 120;

/** First paint for Team Log — keep the stored blob intact, trim the HTTP payload. */
export function capStaffOpsListPayload(state: StaffOpsState): StaffOpsState {
  const crossover_messages = capRecordsPreservingOpen(
    state.crossover_messages,
    STAFF_OPS_LIST_MESSAGE_LIMIT,
    isStaffOpsStatusOpen
  );
  const ids = new Set(crossover_messages.map((item) => item.id));
  return {
    ...state,
    crossover_messages,
    crossover_message_replies: state.crossover_message_replies.filter((reply) => ids.has(reply.crossover_message_id)),
    owner_follow_ups: capRecordsPreservingOpen(
      state.owner_follow_ups,
      STAFF_OPS_LIST_MESSAGE_LIMIT,
      isStaffOpsStatusOpen
    ),
    active_issues: capRecordsPreservingOpen(state.active_issues, STAFF_OPS_LIST_MESSAGE_LIMIT, isStaffOpsStatusOpen)
  };
}

export async function listStaffOps(supabase: SupabaseClient): Promise<StaffOpsState> {
  const state = parseState(await loadState(supabase));
  return enrichStaffOpsActorLabels(supabase, state);
}

/** Rewrite display fields so emails never appear as the submitter/author label. Ownership identity stays on created_by. */
export async function enrichStaffOpsActorLabels(supabase: SupabaseClient, state: StaffOpsState): Promise<StaffOpsState> {
  void supabase;
  const lookup = buildActorNameLookup(
    state.staff_directory.map((member) => ({
      name: member.name,
      email: member.email,
      admin_user_id: member.admin_user_id
    }))
  );

  return {
    ...state,
    crossover_messages: state.crossover_messages.map((item) => ({
      ...item,
      submitted_by: displayActorLabel(item.submitted_by || item.created_by, lookup, "Staff")
    })),
    crossover_message_replies: state.crossover_message_replies.map((reply) => ({
      ...reply,
      created_by: displayActorLabel(reply.created_by, lookup, "Staff")
    })),
    activity_logs: state.activity_logs.map((log) => ({
      ...log,
      created_by: displayActorLabel(log.created_by, lookup, "Staff")
    })),
    notifications: state.notifications.map((notice) => ({
      ...notice,
      created_by: displayActorLabel(notice.created_by, lookup, notice.created_by ?? "System")
    }))
  };
}

export async function appendStaffOpsActivityEntries(
  supabase: SupabaseClient,
  entries: Omit<StaffActivityLog, "id" | "created_at">[],
  options?: StaffOpsWriteOptions
) {
  return mutateStaffOpsState(supabase, (state) => {
    let next = state;
    for (const entry of entries) {
      next = createActivityLog(next, entry);
    }
    return next;
  }, options);
}

export async function dispatchStaffOpsNotificationEvent(
  supabase: SupabaseClient,
  event: StaffOpsNotificationEvent,
  options?: StaffOpsWriteOptions
) {
  return mutateStaffOpsState(supabase, (state) => notifyState(state, event), options);
}

export async function dispatchPersonalStaffEmailNotification(
  supabase: SupabaseClient,
  event: StaffOpsNotificationEvent,
  email: string,
  options?: StaffOpsWriteOptions
) {
  return mutateStaffOpsState(supabase, (state) => appendStaffEmailNotification(state, event, email), options);
}

export function createActivityLog(state: StaffOpsState, input: Omit<StaffActivityLog, "id" | "created_at">) {
  return {
    ...state,
    activity_logs: sortNewest([
      {
        id: newId(),
        created_at: nowIso(),
        ...input
      },
      ...state.activity_logs
    ]).slice(0, 100)
  };
}

function notifyState(state: StaffOpsState, event: StaffOpsNotificationEvent) {
  return dispatchStaffOpsNotifications(state, event);
}

function crossoverTab(): StaffOpsNotificationEvent["sourceTab"] {
  return "user_interactions";
}

function followUpTab(): StaffOpsNotificationEvent["sourceTab"] {
  return "user_interactions";
}

function issueTab(): StaffOpsNotificationEvent["sourceTab"] {
  return "user_interactions";
}

function maybeCreateActiveIssueFromCrossover(state: StaffOpsState, message: CrossoverMessage, actor: string | null) {
  if (!isUrgent(message.priority, message.urgent, message.needs_management_review)) return state;
  if (message.linked_active_issue_id) return state;
  if (state.active_issues.some((issue) => issue.source_table === "crossover_messages" && issue.source_id === message.id && issue.status !== "Archived")) return state;
  const now = nowIso();
  const issue: ActiveIssue = {
    id: newId(),
    title: message.subject,
    category: message.log_type === "Medical / Health Note" ? "Medical / Health" : message.related_dog_name ? "Dog Issue" : "General",
    source: "Team Log",
    source_id: message.id,
    source_table: "crossover_messages",
    reported_by: actor,
    assigned_to: message.assigned_to ?? message.assigned_team ?? null,
    priority: message.priority,
    reported_at: now,
    due_at: message.due_at ?? null,
    status: "Open",
    notes: shiftLogDetails(message),
    resolution_notes: null,
    related_owner_name: message.related_owner_name,
    related_dog_name: message.related_dog_name,
    created_at: now,
    updated_at: now,
    resolved_at: null
  };
  let next = createActivityLog(
    { ...state, active_issues: sortNewest([issue, ...state.active_issues]) },
    {
      activity_type: "issue.auto_created",
      title: `Auto-created issue: ${issue.title}`,
      description: "Created from urgent crossover communication.",
      source_table: "active_issues",
      source_id: issue.id,
      created_by: actor
    }
  );
  return notifyState(next, {
    eventType: "auto_issue",
    sourceTable: "active_issues",
    sourceId: issue.id,
    sourceTab: issueTab(),
    title: `Urgent issue opened: ${issue.title}`,
    body: issue.notes,
    priority: issue.priority,
    urgent: true,
    assignedTo: issue.assigned_to,
    mentionText: issue.notes,
    actor
  });
}

function maybeCreateActiveIssueFromOwnerFollowUp(state: StaffOpsState, followUp: OwnerFollowUp, actor: string | null) {
  if (!isUrgent(followUp.priority, followUp.urgent)) return state;
  if (state.active_issues.some((issue) => issue.source_table === "owner_follow_ups" && issue.source_id === followUp.id && issue.status !== "Archived")) return state;
  const now = nowIso();
  const issue: ActiveIssue = {
    id: newId(),
    title: followUp.subject,
    category: "Owner Issue",
    source: "Owner Follow Up",
    source_id: followUp.id,
    source_table: "owner_follow_ups",
    reported_by: actor,
    assigned_to: followUp.assigned_to,
    priority: followUp.priority,
    reported_at: now,
    due_at: followUp.due_date,
    status: "Open",
    notes: followUp.follow_up_notes,
    resolution_notes: null,
    related_owner_name: followUp.owner_name,
    related_dog_name: followUp.dog_name,
    created_at: now,
    updated_at: now,
    resolved_at: null
  };
  let next = createActivityLog(
    { ...state, active_issues: sortNewest([issue, ...state.active_issues]) },
    {
      activity_type: "issue.auto_created",
      title: `Auto-created issue: ${issue.title}`,
      description: "Created from urgent owner follow up.",
      source_table: "active_issues",
      source_id: issue.id,
      created_by: actor
    }
  );
  return notifyState(next, {
    eventType: "auto_issue",
    sourceTable: "active_issues",
    sourceId: issue.id,
    sourceTab: issueTab(),
    title: `Urgent issue opened: ${issue.title}`,
    body: issue.notes,
    priority: issue.priority,
    urgent: true,
    assignedTo: issue.assigned_to,
    mentionText: issue.notes,
    actor
  });
}

function markLinkedIssuePendingReview(state: StaffOpsState, sourceTable: "crossover_messages" | "owner_follow_ups", sourceId: string, actor: string | null) {
  const now = nowIso();
  return {
    ...state,
    active_issues: state.active_issues.map((issue) => {
      if (issue.source_table !== sourceTable || issue.source_id !== sourceId || issue.status === "Resolved" || issue.status === "Archived") return issue;
      return { ...issue, status: "Pending Review" as StaffOpsStatus, updated_at: now, resolution_notes: issue.resolution_notes ?? "Source item was resolved. Review before closing issue." };
    }),
    activity_logs: sortNewest([
      {
        id: newId(),
        activity_type: "issue.pending_review",
        title: "Linked active issue moved to Pending Review",
        description: "Source item was resolved.",
        source_table: sourceTable,
        source_id: sourceId,
        created_by: actor,
        created_at: now
      },
      ...state.activity_logs
    ]).slice(0, 100)
  };
}

export async function createCrossoverMessage(
  supabase: SupabaseClient,
  input: Record<string, unknown>,
  actor: string | null,
  displayName?: string | null,
  options?: StaffOpsWriteOptions
) {
  const subject = cleanString(input.subject);
  const rawDetails = cleanString(input.details ?? input.message);
  const logType = cleanString(input.log_type, "General Shift Note") || "General Shift Note";
  const assignedTo = optionalString(input.assigned_to) ?? optionalString(input.assigned_team);
  const needsReview = Boolean(input.needs_management_review) || cleanString(input.status) === "Needs Management Review";
  if (!subject || !rawDetails) throw new Error("Subject and details are required.");
  const now = nowIso();
  const priority = normalizePriority(input.priority);
  const status = normalizeStatus(input.status, needsReview ? "Needs Management Review" : "Open");
  const urgent = Boolean(input.urgent);
  const from =
    optionalString(input.from_department) ??
    optionalString(input.department_area) ??
    "Front Desk";
  const to = optionalString(input.to_department) ?? optionalString(input.assigned_team) ?? assignedTo ?? from;
  const details = rawDetails;
  const submitterLabel = cleanString(displayName) || actor;
  const record: CrossoverMessage = {
    id: newId(),
    subject,
    message: details,
    details,
    log_type: logType,
    from_department: from,
    to_department: to,
    priority,
    status,
    related_dog_name: optionalString(input.related_dog_name ?? input.dog_name),
    related_owner_name: optionalString(input.related_owner_name ?? input.owner_name),
    related_route: optionalString(input.related_route),
    traffic_weather_issue: optionalString(input.traffic_weather_issue),
    template_title: optionalString(input.template_title),
    template_id: optionalString(input.template_id),
    template_field_values:
      input.template_field_values && typeof input.template_field_values === "object" && !Array.isArray(input.template_field_values)
        ? Object.fromEntries(
            Object.entries(input.template_field_values as Record<string, unknown>)
              .map(([key, value]) => [key, cleanString(value)])
              .filter(([, value]) => value)
          )
        : null,
    // Keep created_by as the stable identity (email/id) for ownership checks.
    created_by: actor,
    submitted_by: submitterLabel,
    assigned_to: assignedTo,
    assigned_team: optionalString(input.assigned_team) ?? (assignedTo && assignedTo.includes("Team") ? assignedTo : null),
    reported_to: assignedTo ?? to,
    department_area: optionalString(input.department_area) ?? from,
    due_at: normalizeDate(input.due_at),
    reminder_at: normalizeDate(input.reminder_at),
    needs_management_review: needsReview,
    linked_owner_follow_up_id: null,
    linked_active_issue_id: null,
    management_alerted_at: null,
    urgent,
    created_at: now,
    updated_at: now,
    resolved_at: null,
    archived_at: null,
    resolution_notes: null
  };
  const alertNow = isUrgent(record.priority, record.urgent, record.needs_management_review);

  await mutateStaffOpsState(supabase, (state) => {
    let next = createActivityLog({ ...state, crossover_messages: sortNewest([record, ...state.crossover_messages]) }, {
      activity_type: "shift_log.created",
      title: `Log created: ${record.subject}`,
      description: `${record.log_type} • ${shiftLogAssignedLabel(record)} • By ${submitterLabel ?? "Staff"}`,
      source_table: "crossover_messages",
      source_id: record.id,
      created_by: submitterLabel
    });

    if (Boolean(input.create_owner_follow_up)) {
      const followUpResult = appendOwnerFollowUpFromLogState(next, record, actor);
      next = followUpResult.state;
      record.linked_owner_follow_up_id = followUpResult.followUpId;
    }
    if (
      Boolean(input.create_active_issue) ||
      (record.log_type === "Owner Complaint" && isUrgent(record.priority, record.urgent, record.needs_management_review))
    ) {
      next = maybeCreateActiveIssueFromCrossover(next, record, actor);
      const linked = next.active_issues.find(
        (issue) => issue.source_table === "crossover_messages" && issue.source_id === record.id
      );
      if (linked) record.linked_active_issue_id = linked.id;
    }

    if (alertNow) {
      next = notifyState(next, {
        eventType: "created",
        sourceTable: "crossover_messages",
        sourceId: record.id,
        sourceTab: crossoverTab(),
        title: `Management alert: ${record.subject}`,
        body: buildShiftLogAlertBody(record),
        priority: record.priority,
        urgent: record.urgent,
        needsManagementReview: record.needs_management_review,
        assignedTo: record.assigned_to ?? record.assigned_team,
        actor
      });
      record.management_alerted_at = now;
      next = {
        ...next,
        crossover_messages: next.crossover_messages.map((item) =>
          item.id === record.id ? { ...record, management_alerted_at: now } : item
        )
      };
      next = createActivityLog(next, {
        activity_type: "shift_log.management_alerted",
        title: "Management alerted",
        description: record.subject,
        source_table: "crossover_messages",
        source_id: record.id,
        created_by: actor
      });
    }

    return {
      ...next,
      crossover_messages: next.crossover_messages.map((item) => (item.id === record.id ? { ...item, ...record } : item))
    };
  }, options);
  if (alertNow) {
    const { triggerShellyAlertFireAndForget } = await import("@/lib/shelly-alert");
    triggerShellyAlertFireAndForget("urgent_front_desk", `front-desk:${record.id}`);
  }
  if (staffContentNeedsSuperAdminSms(record)) {
    const keyword = findSuperAdminSmsKeyword(record.subject, record.details, record.message);
    sendSuperAdminSmsAlertFireAndForget(
      {
        kind: keyword ? "keyword_alert" : "front_desk_note",
        title: keyword
          ? `Keyword alert (${keyword}): ${record.subject}`
          : `${record.priority}${record.urgent ? "/URGENT" : ""} note: ${record.subject}`,
        detail: buildShiftLogAlertBody(record),
        idempotencyKey: `sa-sms:front-desk:${record.id}:created`,
        adminPath: "/admin?board=staff&tab=crossover_communication"
      },
      supabase
    );
  }
  if (record.needs_management_review || record.priority === "Critical" || record.urgent) {
    try {
      await persistExecutiveEventEmail(supabase, {
        eventType: "team_log",
        title: `Team Log: ${record.subject}`,
        body: buildShiftLogAlertBody(record),
        urgent: record.priority === "Critical" || record.urgent,
        sourceTable: "crossover_messages",
        sourceId: record.id,
        dedupeKey: `team-log:${record.id}:created`,
        adminPath: "/admin?board=staff&tab=user_interactions"
      });
    } catch (error) {
      console.error("Executive assistant outbox enqueue failed (team log saved)", error);
    }
  }
  return record;
}

export async function createCrossoverMessages(
  supabase: SupabaseClient,
  entries: Record<string, unknown>[],
  actor: string | null,
  displayName?: string | null,
  options?: StaffOpsWriteOptions
) {
  if (!entries.length) throw new Error("Add at least one entry.");
  if (entries.length > 25) throw new Error("Submit up to 25 entries at a time.");
  const records: CrossoverMessage[] = [];
  const errors: string[] = [];
  for (const [index, entry] of entries.entries()) {
    try {
      // Client revision applies to the first row only; later rows rely on internal OCC retries.
      const rowOpts = index === 0 ? options : undefined;
      records.push(await createCrossoverMessage(supabase, entry, actor, displayName, rowOpts));
    } catch (error) {
      errors.push(`Row ${index + 1}: ${error instanceof Error ? error.message : "Unable to save."}`);
    }
  }
  if (!records.length) throw new Error(errors[0] || "Unable to save entries.");
  return {
    records,
    saved: records.length,
    failed: errors.length,
    errors
  };
}

function shiftLogAssignedLabel(record: CrossoverMessage) {
  return record.assigned_to ?? record.assigned_team ?? "Unassigned";
}

function buildShiftLogAlertBody(record: CrossoverMessage) {
  return [
    `Type: ${record.log_type ?? "General Shift Note"}`,
    `Priority: ${record.priority}${record.urgent ? " (Urgent)" : ""}`,
    `Submitted by: ${record.submitted_by ?? record.created_by ?? "Staff"}`,
    record.assigned_to || record.assigned_team ? `Assigned to: ${record.assigned_to ?? record.assigned_team}` : null,
    record.related_dog_name ? `Dog: ${record.related_dog_name}` : null,
    record.related_owner_name ? `Owner: ${record.related_owner_name}` : null,
    "",
    shiftLogDetails(record)
  ]
    .filter(Boolean)
    .join("\n");
}

function appendOwnerFollowUpFromLogState(state: StaffOpsState, record: CrossoverMessage, actor: string | null) {
  const now = nowIso();
  const followUp: OwnerFollowUp = {
    id: newId(),
    subject: record.subject,
    owner_name: record.related_owner_name ?? "Owner follow-up",
    dog_name: record.related_dog_name,
    logged_by: actor,
    assigned_to: record.assigned_to ?? record.assigned_team ?? "Front Desk Team",
    department: record.department_area ?? null,
    priority: record.priority,
    due_date: record.due_at ?? null,
    status: "Open",
    follow_up_notes: shiftLogDetails(record),
    resolution_notes: null,
    source: "Team Log",
    source_id: record.id,
    urgent: record.urgent,
    created_at: now,
    updated_at: now,
    resolved_at: null
  };
  return {
    followUpId: followUp.id,
    state: createActivityLog({ ...state, owner_follow_ups: sortNewest([followUp, ...state.owner_follow_ups]) }, {
      activity_type: "follow_up.created_from_log",
      title: `Owner Follow Up created from log: ${record.subject}`,
      description: `Assigned to ${followUp.assigned_to}`,
      source_table: "owner_follow_ups",
      source_id: followUp.id,
      created_by: actor
    })
  };
}

export async function replyToCrossoverMessage(
  supabase: SupabaseClient,
  id: string,
  message: unknown,
  actor: string | null,
  updateType = "Internal Note",
  displayName?: string | null,
  options?: StaffOpsWriteOptions
) {
  const text = cleanString(message);
  if (!text) throw new Error("Update text is required.");
  const authorLabel = cleanString(displayName) || actor;
  let parent!: CrossoverMessage;
  const reply: CrossoverReply = {
    id: newId(),
    crossover_message_id: id,
    message: text,
    update_type: cleanString(updateType, "Team Update") || "Team Update",
    created_by: authorLabel,
    created_at: nowIso()
  };
  await mutateStaffOpsState(supabase, (state) => {
    const found = state.crossover_messages.find((item) => item.id === id);
    if (!found) throw new Error("Shift log entry not found.");
    parent = found;
    const replies = sortNewest([reply, ...state.crossover_message_replies]).slice(0, 5_000);
    return createActivityLog({ ...state, crossover_message_replies: replies }, {
      activity_type: "shift_log.update_added",
      title: "Update added to shift log",
      description: `${authorLabel ?? "Staff"}: ${text}`,
      source_table: "crossover_messages",
      source_id: id,
      created_by: authorLabel
    });
  }, options);
  const commentKeyword = findSuperAdminSmsKeyword(text);
  if (isCriticalOrUrgentStaffNote(parent) || commentKeyword) {
    sendSuperAdminSmsAlertFireAndForget(
      {
        kind: commentKeyword ? "keyword_alert" : "front_desk_comment",
        title: commentKeyword
          ? `Keyword alert (${commentKeyword}) on note: ${parent.subject}`
          : `Comment on ${parent.priority} note: ${parent.subject}`,
        detail: `${authorLabel ?? "Staff"}: ${text}`,
        idempotencyKey: `sa-sms:front-desk-reply:${reply.id}`,
        adminPath: "/admin?board=staff&tab=crossover_communication"
      },
      supabase
    );
  }
  return reply;
}

function resolveLinkedOwnerFollowUp(
  state: StaffOpsState,
  followUpId: string,
  resolutionNote: string | null | undefined,
  now: string
): StaffOpsState {
  return {
    ...state,
    owner_follow_ups: state.owner_follow_ups.map((item) => {
      if (item.id !== followUpId || !isStaffOpsStatusOpen(item.status)) return item;
      return {
        ...item,
        status: "Resolved" as StaffOpsStatus,
        resolved_at: item.resolved_at ?? now,
        resolution_notes: (resolutionNote?.trim() || item.resolution_notes) ?? null,
        updated_at: now
      };
    })
  };
}

function applyCrossoverMessagePatch(
  state: StaffOpsState,
  id: string,
  patch: Record<string, unknown>,
  actor: string | null,
  now = nowIso()
) {
  const previous = state.crossover_messages.find((item) => item.id === id);
  if (!previous) throw new Error("Shift log entry not found.");
  let updated: CrossoverMessage | null = null;
  let next: StaffOpsState = {
    ...state,
    crossover_messages: state.crossover_messages.map((item) => {
      if (item.id !== id) return item;
      const needsReview =
        patch.needs_management_review !== undefined ? Boolean(patch.needs_management_review) : item.needs_management_review ?? false;
      let status = normalizeStatus(patch.status, item.status);
      const details =
        patch.details !== undefined
          ? cleanString(patch.details)
          : patch.message !== undefined
            ? cleanString(patch.message)
            : item.details ?? item.message;
      const nextLogType = patch.log_type !== undefined ? cleanString(patch.log_type, "General Shift Note") : item.log_type ?? "General Shift Note";
      const candidate: CrossoverMessage = {
        ...item,
        subject: patch.subject !== undefined ? cleanString(patch.subject) : item.subject,
        message: details,
        details,
        log_type: nextLogType
      };
      // Assessment-dog "Resolved" becomes Check Out so it stays on today's Crossover Log.
      if (patch.status !== undefined && (status === "Resolved" || status === "Completed") && isAssessmentDogLog(candidate)) {
        status = "Check Out";
      }
      updated = {
        ...item,
        subject: candidate.subject,
        message: details,
        details,
        log_type: nextLogType,
        priority: patch.priority !== undefined ? normalizePriority(patch.priority) : item.priority,
        status,
        related_dog_name: patch.related_dog_name !== undefined ? optionalString(patch.related_dog_name ?? patch.dog_name) : item.related_dog_name,
        related_owner_name:
          patch.related_owner_name !== undefined ? optionalString(patch.related_owner_name ?? patch.owner_name) : item.related_owner_name,
        assigned_to: patch.assigned_to !== undefined ? optionalString(patch.assigned_to) : item.assigned_to,
        assigned_team: patch.assigned_team !== undefined ? optionalString(patch.assigned_team) : item.assigned_team,
        reported_to: patch.reported_to !== undefined ? optionalString(patch.reported_to) : item.reported_to ?? item.assigned_to,
        department_area: patch.department_area !== undefined ? optionalString(patch.department_area) : item.department_area,
        due_at: patch.due_at !== undefined ? normalizeDate(patch.due_at) : item.due_at ?? null,
        reminder_at: patch.reminder_at !== undefined ? normalizeDate(patch.reminder_at) : item.reminder_at ?? null,
        needs_management_review: needsReview || status === "Needs Management Review",
        urgent: patch.urgent !== undefined ? Boolean(patch.urgent) : item.urgent,
        linked_owner_follow_up_id:
          patch.linked_owner_follow_up_id !== undefined ? optionalString(patch.linked_owner_follow_up_id) : item.linked_owner_follow_up_id ?? null,
        linked_active_issue_id:
          patch.linked_active_issue_id !== undefined ? optionalString(patch.linked_active_issue_id) : item.linked_active_issue_id ?? null,
        updated_at: now,
        resolved_at:
          status === "Resolved" || status === "Completed" || status === "Check Out"
            ? item.resolved_at ?? now
            : isStaffOpsStatusOpen(status)
              ? null
              : status === "Archived"
                ? item.resolved_at
                : null,
        archived_at:
          status === "Archived" ? item.archived_at ?? now : isStaffOpsStatusOpen(status) ? null : item.archived_at ?? null,
        resolution_notes:
          patch.resolution_notes !== undefined ? optionalString(patch.resolution_notes) : item.resolution_notes ?? null
      };
      return updated;
    })
  };
  if (!updated) throw new Error("Shift log entry not found.");
  const updatedRecord = updated as CrossoverMessage;
  if (updatedRecord.status === "Resolved" || updatedRecord.status === "Completed" || updatedRecord.status === "Check Out") {
    next = markLinkedIssuePendingReview(next, "crossover_messages", updatedRecord.id, actor);
    if (updatedRecord.linked_owner_follow_up_id) {
      next = resolveLinkedOwnerFollowUp(
        next,
        updatedRecord.linked_owner_follow_up_id,
        updatedRecord.resolution_notes,
        now
      );
    }
  }
  if (Boolean(patch.create_active_issue)) next = maybeCreateActiveIssueFromCrossover(next, updatedRecord, actor);
  if (Boolean(patch.create_owner_follow_up)) {
    const followUpResult = appendOwnerFollowUpFromLogState(next, updatedRecord, actor);
    next = followUpResult.state;
    updatedRecord.linked_owner_follow_up_id = followUpResult.followUpId;
    next = {
      ...next,
      crossover_messages: next.crossover_messages.map((item) =>
        item.id === updatedRecord.id ? { ...updatedRecord, linked_owner_follow_up_id: followUpResult.followUpId } : item
      )
    };
  }

  next = createActivityLog(next, {
    activity_type: "shift_log.updated",
    title: `Log updated: ${updatedRecord.subject}`,
    description: `Status: ${updatedRecord.status}`,
    source_table: "crossover_messages",
    source_id: updatedRecord.id,
    created_by: actor
  });

  const wasAlerting = isUrgent(previous.priority, previous.urgent, previous.needs_management_review);
  const shouldAlert = isUrgent(updatedRecord.priority, updatedRecord.urgent, updatedRecord.needs_management_review);
  const priorityIncreased = priorityRank(updatedRecord.priority) > priorityRank(previous.priority);
  const reviewTurnedOn = !previous.needs_management_review && updatedRecord.needs_management_review;
  const shouldSendAlert = shouldAlert && (!wasAlerting || priorityIncreased || reviewTurnedOn || !previous.management_alerted_at);

  if (shouldSendAlert) {
    next = notifyState(next, {
      eventType: "updated",
      sourceTable: "crossover_messages",
      sourceId: updatedRecord.id,
      sourceTab: crossoverTab(),
      title: `Management alert: ${updatedRecord.subject}`,
      body: buildShiftLogAlertBody(updatedRecord),
      priority: updatedRecord.priority,
      urgent: updatedRecord.urgent,
      needsManagementReview: updatedRecord.needs_management_review,
      assignedTo: updatedRecord.assigned_to ?? updatedRecord.assigned_team,
      actor
    });
    next = {
      ...next,
      crossover_messages: next.crossover_messages.map((item) =>
        item.id === updatedRecord.id ? { ...item, management_alerted_at: now } : item
      )
    };
    next = createActivityLog(next, {
      activity_type: "shift_log.management_alerted",
      title: "Management alerted",
      description: updatedRecord.subject,
      source_table: "crossover_messages",
      source_id: updatedRecord.id,
      created_by: actor
    });
  }

  return { state: next, updated: updatedRecord };
}

export async function updateCrossoverMessage(
  supabase: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
): Promise<{ record: CrossoverMessage; reply: CrossoverReply | null }> {
  let previous: CrossoverMessage | undefined;
  let updated!: CrossoverMessage;
  let reply: CrossoverReply | null = null;

  await mutateStaffOpsState(supabase, (state) => {
    previous = state.crossover_messages.find((item) => item.id === id);
    if (!previous) throw new Error("Shift log entry not found.");
    const nextStatus = patch.status !== undefined ? normalizeStatus(patch.status, previous.status) : previous.status;
    const nextPriority = patch.priority !== undefined ? normalizePriority(patch.priority) : previous.priority;
    const nextUrgent = patch.urgent !== undefined ? Boolean(patch.urgent) : previous.urgent;
    assertResolutionNoteIfRequired(nextPriority, nextUrgent, nextStatus, patch.resolution_notes);

    const { state: patched, updated: record } = applyCrossoverMessagePatch(state, id, patch, actor);
    updated = record;
    let next = patched;

    const previousResolution = String(previous.resolution_notes ?? "").trim();
    const nextResolution = String(updated.resolution_notes ?? "").trim();
    const resolutionChanged = Boolean(nextResolution && nextResolution !== previousResolution);
    const statusChanged = previous.status !== updated.status;
    if (resolutionChanged || (statusChanged && nextResolution)) {
      reply = {
        id: newId(),
        crossover_message_id: id,
        message: resolutionChanged
          ? nextResolution
          : `${updated.status}${nextResolution ? ` — ${nextResolution}` : ""}`,
        update_type: resolutionChanged ? "Resolution" : "Status Update",
        created_by: actor,
        created_at: nowIso()
      };
      next = {
        ...next,
        crossover_message_replies: sortNewest([reply, ...next.crossover_message_replies]).slice(0, 5_000)
      };
    }
    return next;
  }, options);

  const wasAlert = previous ? staffContentNeedsSuperAdminSms(previous) : false;
  const nowAlert = staffContentNeedsSuperAdminSms(updated);
  if (nowAlert && !wasAlert) {
    const keyword = findSuperAdminSmsKeyword(updated.subject, updated.details, updated.message);
    sendSuperAdminSmsAlertFireAndForget(
      {
        kind: keyword ? "keyword_alert" : "front_desk_note",
        title: keyword
          ? `Keyword alert (${keyword}): ${updated.subject}`
          : `${updated.priority}${updated.urgent ? "/URGENT" : ""} note escalated: ${updated.subject}`,
        detail: buildShiftLogAlertBody(updated),
        idempotencyKey: `sa-sms:front-desk:${updated.id}:escalated`,
        adminPath: "/admin?board=staff&tab=user_interactions"
      },
      supabase
    );
    try {
      await persistExecutiveEventEmail(supabase, {
        eventType: "team_log",
        title: `Team Log escalated: ${updated.subject}`,
        body: buildShiftLogAlertBody(updated),
        urgent: true,
        sourceTable: "crossover_messages",
        sourceId: updated.id,
        dedupeKey: `team-log:${updated.id}:escalated`,
        adminPath: "/admin?board=staff&tab=user_interactions"
      });
    } catch (error) {
      console.error("Executive assistant outbox enqueue failed (team log update saved)", error);
    }
  }
  return { record: updated, reply };
}

export async function reopenCrossoverMessage(
  supabase: SupabaseClient,
  id: string,
  actor: string | null,
  displayName: string | null,
  options?: StaffOpsWriteOptions
): Promise<CrossoverMessage> {
  let reopened!: CrossoverMessage;
  await mutateStaffOpsState(supabase, (state) => {
    const { state: patched, updated } = applyCrossoverMessagePatch(state, id, { status: "Open" }, actor);
    reopened = updated;
    const message = `Reopened by ${displayName?.trim() || actor || "staff"}.`;
    const reply: CrossoverReply = {
      id: newId(),
      crossover_message_id: id,
      message,
      update_type: "Reopen",
      created_by: actor,
      created_at: nowIso()
    };
    return {
      ...patched,
      crossover_message_replies: sortNewest([reply, ...patched.crossover_message_replies]).slice(0, 5_000)
    };
  }, options);
  return reopened;
}

export async function moveCrossoverMessages(
  supabase: SupabaseClient,
  ids: string[],
  targetLog: "crossover" | "open" | "archived",
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  const uniqueIds = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!uniqueIds.length) throw new Error("Select at least one log entry to move.");
  if (!["crossover", "open", "archived"].includes(targetLog)) {
    throw new Error("Choose Crossover Log, Open Log, or Archived Log.");
  }

  const now = nowIso();
  const idSet = new Set(uniqueIds);
  let moved = 0;
  const label =
    targetLog === "open" ? "Open Log" : targetLog === "archived" ? "Archived Log" : "Crossover Log";

  await mutateStaffOpsState(supabase, (state) => {
    const crossover_messages = state.crossover_messages.map((item) => {
      if (!idSet.has(item.id)) return item;
      moved += 1;
      if (targetLog === "open") {
        return {
          ...item,
          status: "Open" as const,
          resolved_at: null,
          archived_at: null,
          updated_at: now
        };
      }
      if (targetLog === "archived") {
        return {
          ...item,
          status: "Archived" as const,
          archived_at: item.archived_at ?? now,
          updated_at: now
        };
      }
      return {
        ...item,
        status: "Open" as const,
        resolved_at: null,
        archived_at: null,
        updated_at: now
      };
    });

    if (!moved) throw new Error("No matching log entries found to move.");

    let next: StaffOpsState = {
      ...state,
      crossover_messages: sortNewest(crossover_messages)
    };
    next = createActivityLog(next, {
      activity_type: "shift_log.moved",
      title: `Moved ${moved} log entr${moved === 1 ? "y" : "ies"} to ${label}`,
      description: uniqueIds.slice(0, 8).join(", "),
      source_table: "crossover_messages",
      source_id: null,
      created_by: actor
    });
    return next;
  }, options);
  return { moved, target_log: targetLog, ids: uniqueIds };
}

export async function bulkUpdateCrossoverMessages(
  supabase: SupabaseClient,
  ids: string[],
  patch: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  const uniqueIds = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!uniqueIds.length) throw new Error("Select at least one log entry.");

  const updatedIds: string[] = [];
  const now = nowIso();
  await mutateStaffOpsState(supabase, (state) => {
    let next = state;
    for (const id of uniqueIds) {
      if (!next.crossover_messages.some((item) => item.id === id)) continue;
      const result = applyCrossoverMessagePatch(next, id, patch, actor, now);
      next = result.state;
      updatedIds.push(id);
    }
    if (!updatedIds.length) throw new Error("No matching log entries found.");
    return next;
  }, options);
  return { updated: updatedIds.length, ids: updatedIds };
}

export async function deleteCrossoverMessage(
  supabase: SupabaseClient,
  id: string,
  actor: string | null,
  deleteOptions: { email?: string | null; adminUserId?: string | null; role?: string | null },
  writeOptions?: StaffOpsWriteOptions
) {
  await mutateStaffOpsState(supabase, (state) => {
    const existing = state.crossover_messages.find((item) => item.id === id);
    if (!existing) throw new Error("Shift log entry not found.");
    if (!canDeleteFrontDeskLogEntry(existing, deleteOptions)) {
      throw new Error("You can only delete Team Log entries that you created.");
    }

    let next: StaffOpsState = {
      ...state,
      crossover_messages: state.crossover_messages.filter((item) => item.id !== id),
      crossover_message_replies: state.crossover_message_replies.filter((reply) => reply.crossover_message_id !== id)
    };
    next = createActivityLog(next, {
      activity_type: "shift_log.deleted",
      title: `Log deleted: ${existing.subject}`,
      description: `Deleted by ${actor ?? "Staff"}`,
      source_table: "crossover_messages",
      source_id: id,
      created_by: actor
    });
    return next;
  }, writeOptions);
  return { id };
}

export async function createOwnerFollowUp(
  supabase: SupabaseClient,
  input: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  const subject = cleanString(input.subject);
  const owner = cleanString(input.owner_name);
  const assignedTo = cleanString(input.assigned_to);
  if (!subject || !owner || !assignedTo) throw new Error("Subject, owner, and assigned to are required.");
  const now = nowIso();
  const record: OwnerFollowUp = {
    id: newId(),
    subject,
    owner_name: owner,
    dog_name: optionalString(input.dog_name),
    logged_by: actor,
    assigned_to: assignedTo,
    department: optionalString(input.department),
    priority: normalizePriority(input.priority),
    due_date: normalizeDate(input.due_date),
    status: "Open",
    follow_up_notes: optionalString(input.follow_up_notes),
    resolution_notes: optionalString(input.resolution_notes),
    source: cleanString(input.source, "Manual") || "Manual",
    source_id: optionalString(input.source_id),
    urgent: Boolean(input.urgent),
    created_at: now,
    updated_at: now,
    resolved_at: null
  };
  await mutateStaffOpsState(supabase, (state) => {
    let next = createActivityLog({ ...state, owner_follow_ups: sortNewest([record, ...state.owner_follow_ups]) }, {
      activity_type: "follow_up.created",
      title: `New follow up: ${record.subject}`,
      description: `Assigned to ${record.assigned_to}`,
      source_table: "owner_follow_ups",
      source_id: record.id,
      created_by: actor
    });
    next = maybeCreateActiveIssueFromOwnerFollowUp(next, record, actor);
    return notifyState(next, {
      eventType: "created",
      sourceTable: "owner_follow_ups",
      sourceId: record.id,
      sourceTab: followUpTab(),
      title: `New follow-up: ${record.subject}`,
      body: record.follow_up_notes,
      priority: record.priority,
      urgent: record.urgent,
      assignedTo: record.assigned_to,
      mentionText: record.follow_up_notes,
      actor
    });
  }, options);
  if (
    staffContentNeedsSuperAdminSms({
      priority: record.priority,
      urgent: record.urgent,
      subject: record.subject,
      details: record.follow_up_notes
    })
  ) {
    const keyword = findSuperAdminSmsKeyword(record.subject, record.follow_up_notes);
    sendSuperAdminSmsAlertFireAndForget(
      {
        kind: keyword ? "keyword_alert" : "front_desk_note",
        title: keyword
          ? `Keyword alert (${keyword}): ${record.subject}`
          : `Follow-up ${record.priority}: ${record.subject}`,
        detail: [record.owner_name, record.dog_name, record.follow_up_notes].filter(Boolean).join(" · "),
        idempotencyKey: `sa-sms:follow-up:${record.id}:created`,
        adminPath: "/admin?board=staff&tab=owner_follow_up"
      },
      supabase
    );
  }
  return record;
}

export async function updateOwnerFollowUp(
  supabase: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  let updatedRecord!: OwnerFollowUp;
  await mutateStaffOpsState(supabase, (state) => {
    const now = nowIso();
    const existing = state.owner_follow_ups.find((item) => item.id === id);
    if (!existing) throw new Error("Owner follow up not found.");
    const status = normalizeStatus(patch.status, existing.status);
    const priority = patch.priority !== undefined ? normalizePriority(patch.priority) : existing.priority;
    const urgent = patch.urgent !== undefined ? Boolean(patch.urgent) : existing.urgent;
    assertResolutionNoteIfRequired(priority, urgent, status, patch.resolution_notes);

    let updated: OwnerFollowUp | null = null;
    let next: StaffOpsState = {
      ...state,
      owner_follow_ups: state.owner_follow_ups.map((item) => {
        if (item.id !== id) return item;
        updated = {
          ...item,
          subject: patch.subject !== undefined ? cleanString(patch.subject) : item.subject,
          owner_name: patch.owner_name !== undefined ? cleanString(patch.owner_name) : item.owner_name,
          dog_name: patch.dog_name !== undefined ? optionalString(patch.dog_name) : item.dog_name,
          assigned_to: patch.assigned_to !== undefined ? optionalString(patch.assigned_to) : item.assigned_to,
          department: patch.department !== undefined ? optionalString(patch.department) : item.department,
          priority,
          due_date: patch.due_date !== undefined ? normalizeDate(patch.due_date) : item.due_date,
          status,
          follow_up_notes: patch.follow_up_notes !== undefined ? optionalString(patch.follow_up_notes) : item.follow_up_notes,
          resolution_notes:
            patch.resolution_notes !== undefined ? optionalString(patch.resolution_notes) : item.resolution_notes ?? null,
          source: patch.source !== undefined ? cleanString(patch.source, "Manual") : item.source,
          urgent,
          updated_at: now,
          resolved_at:
            status === "Resolved" || status === "Completed" || status === "Check Out"
              ? item.resolved_at ?? now
              : isStaffOpsStatusOpen(status)
                ? null
                : item.resolved_at
        };
        return updated;
      })
    };
    if (!updated) throw new Error("Owner follow up not found.");
    updatedRecord = updated;
    if (updatedRecord.status === "Resolved") {
      next = markLinkedIssuePendingReview(next, "owner_follow_ups", updatedRecord.id, actor);
    }
    next = maybeCreateActiveIssueFromOwnerFollowUp(next, updatedRecord, actor);
    next = createActivityLog(next, {
      activity_type: "follow_up.updated",
      title: `Updated follow up: ${updatedRecord.subject}`,
      description: `Status: ${updatedRecord.status}`,
      source_table: "owner_follow_ups",
      source_id: updatedRecord.id,
      created_by: actor
    });
    next = notifyState(next, {
      eventType: "updated",
      sourceTable: "owner_follow_ups",
      sourceId: updatedRecord.id,
      sourceTab: followUpTab(),
      title: `Follow-up updated: ${updatedRecord.subject}`,
      body: updatedRecord.follow_up_notes,
      priority: updatedRecord.priority,
      urgent: updatedRecord.urgent,
      assignedTo: updatedRecord.assigned_to,
      mentionText: updatedRecord.follow_up_notes,
      actor
    });
    return next;
  }, options);
  return updatedRecord;
}

export async function createActiveIssue(
  supabase: SupabaseClient,
  input: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  const title = cleanString(input.title);
  if (!title) throw new Error("Issue title is required.");
  const now = nowIso();
  const record: ActiveIssue = {
    id: newId(),
    title,
    category: normalizeCategory(input.category),
    source: normalizeSource(input.source),
    source_id: optionalString(input.source_id),
    source_table: optionalString(input.source_table),
    reported_by: actor,
    assigned_to: optionalString(input.assigned_to),
    priority: normalizePriority(input.priority),
    reported_at: now,
    due_at: normalizeDate(input.due_at),
    status: "Open",
    notes: optionalString(input.notes),
    resolution_notes: optionalString(input.resolution_notes),
    related_owner_name: optionalString(input.related_owner_name),
    related_dog_name: optionalString(input.related_dog_name),
    created_at: now,
    updated_at: now,
    resolved_at: null
  };
  await mutateStaffOpsState(supabase, (state) =>
    notifyState(
      createActivityLog({ ...state, active_issues: sortNewest([record, ...state.active_issues]) }, {
        activity_type: "issue.created",
        title: `New issue: ${record.title}`,
        description: `${record.category} • ${record.priority}`,
        source_table: "active_issues",
        source_id: record.id,
        created_by: actor
      }),
      {
        eventType: "created",
        sourceTable: "active_issues",
        sourceId: record.id,
        sourceTab: issueTab(),
        title: `New active issue: ${record.title}`,
        body: record.notes,
        priority: record.priority,
        assignedTo: record.assigned_to,
        mentionText: record.notes,
        actor
      }
    )
  , options);
  if (record.priority === "Urgent" || record.priority === "High" || record.priority === "Critical") {
    const { triggerShellyAlertFireAndForget } = await import("@/lib/shelly-alert");
    triggerShellyAlertFireAndForget("urgent_front_desk", `active-issue:${record.id}`);
  }
  if (
    staffContentNeedsSuperAdminSms({
      priority: record.priority,
      subject: record.title,
      details: record.notes
    })
  ) {
    const keyword = findSuperAdminSmsKeyword(record.title, record.notes, record.related_dog_name, record.related_owner_name);
    sendSuperAdminSmsAlertFireAndForget(
      {
        kind: keyword ? "keyword_alert" : "front_desk_note",
        title: keyword
          ? `Keyword alert (${keyword}): ${record.title}`
          : `Active issue ${record.priority}: ${record.title}`,
        detail: [record.category, record.related_dog_name, record.notes].filter(Boolean).join(" · "),
        idempotencyKey: `sa-sms:active-issue:${record.id}:created`,
        adminPath: "/admin?board=staff&tab=active_issues"
      },
      supabase
    );
  }
  return record;
}

export async function updateActiveIssue(
  supabase: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  actor: string | null,
  options?: StaffOpsWriteOptions
) {
  let updatedRecord!: ActiveIssue;
  await mutateStaffOpsState(supabase, (state) => {
    const now = nowIso();
    const existing = state.active_issues.find((item) => item.id === id);
    if (!existing) throw new Error("Active issue not found.");
    const status = normalizeStatus(patch.status, existing.status);
    const priority = patch.priority !== undefined ? normalizePriority(patch.priority) : existing.priority;
    assertResolutionNoteIfRequired(priority, false, status, patch.resolution_notes);

    let updated: ActiveIssue | null = null;
    const updatedState = {
      ...state,
      active_issues: state.active_issues.map((item) => {
        if (item.id !== id) return item;
        updated = {
          ...item,
          title: patch.title !== undefined ? cleanString(patch.title) : item.title,
          category: patch.category !== undefined ? normalizeCategory(patch.category) : item.category,
          source: patch.source !== undefined ? normalizeSource(patch.source) : item.source,
          assigned_to: patch.assigned_to !== undefined ? optionalString(patch.assigned_to) : item.assigned_to,
          priority,
          due_at: patch.due_at !== undefined ? normalizeDate(patch.due_at) : item.due_at,
          status,
          notes: patch.notes !== undefined ? optionalString(patch.notes) : item.notes,
          resolution_notes: patch.resolution_notes !== undefined ? optionalString(patch.resolution_notes) : item.resolution_notes,
          related_owner_name:
            patch.related_owner_name !== undefined ? optionalString(patch.related_owner_name) : item.related_owner_name,
          related_dog_name: patch.related_dog_name !== undefined ? optionalString(patch.related_dog_name) : item.related_dog_name,
          updated_at: now,
          resolved_at:
            status === "Resolved" || status === "Completed" || status === "Check Out"
              ? item.resolved_at ?? now
              : isStaffOpsStatusOpen(status)
                ? null
                : item.resolved_at
        };
        return updated;
      })
    };
    if (!updated) throw new Error("Active issue not found.");
    updatedRecord = updated;
    return notifyState(
      createActivityLog(updatedState, {
        activity_type: "issue.updated",
        title: `Updated issue: ${updatedRecord.title}`,
        description: `Status: ${updatedRecord.status}`,
        source_table: "active_issues",
        source_id: id,
        created_by: actor
      }),
      {
        eventType: "updated",
        sourceTable: "active_issues",
        sourceId: id,
        sourceTab: issueTab(),
        title: `Active issue updated: ${updatedRecord.title}`,
        body: updatedRecord.notes,
        priority: updatedRecord.priority,
        assignedTo: updatedRecord.assigned_to,
        mentionText: updatedRecord.notes,
        actor
      }
    );
  }, options);
  return updatedRecord;
}

async function assertDirectoryLoginChange(
  supabase: SupabaseClient,
  loginActor: DirectoryLoginActor | undefined,
  actorAdminId: string | null | undefined,
  input: Parameters<typeof directoryLoginChangeError>[2]
) {
  const actor = loginActor ?? { adminUserId: actorAdminId ?? null, legacyRole: null, email: null };
  const error = await directoryLoginChangeError(supabase, actor, input);
  if (error) throw new StaffOpsAuthorizationError(error);
}

export async function createStaffDirectoryMember(
  supabase: SupabaseClient,
  input: Record<string, unknown>,
  actor: string | null,
  actorAdminId?: string | null,
  writeOptions?: StaffOpsWriteOptions,
  loginActor?: DirectoryLoginActor
) {
  validateStaffDirectoryFields(input, { partial: false });
  const name = cleanString(input.name);
  if (!name) throw new Error("Staff member name is required.");
  const now = nowIso();
  const email = optionalString(input.email);
  const dashboardRole = (input.dashboard_role as AdminUserRole | null | undefined) ?? null;
  const department =
    cleanString(input.department, departmentForDashboardRole(dashboardRole) ?? FRONT_DESK_DEPARTMENT) ||
    departmentForDashboardRole(dashboardRole) ||
    FRONT_DESK_DEPARTMENT;
  await assertDirectoryLoginChange(supabase, loginActor, actorAdminId, {
    email,
    dashboard_role: dashboardRole,
    department,
    temp_password: optionalString(input.temp_password),
    confirm_password: optionalString(input.confirm_password)
  });
  const login = await syncStaffDirectoryLoginAccount(
    supabase,
    {
      name,
      email,
      dashboard_role: dashboardRole,
      department,
      temp_password: optionalString(input.temp_password),
      confirm_password: optionalString(input.confirm_password)
    },
    actorAdminId ?? null
  );
  const member: StaffDirectoryMember = {
    id: newId(),
    name,
    role: optionalString(input.role),
    department,
    email,
    phone: optionalString(input.phone),
    status: input.status === "Inactive" ? "Inactive" : "Active",
    notes: optionalString(input.notes),
    checklist_items: normalizeChecklistItems(input.checklist_items),
    admin_user_id: login.admin_user_id,
    dashboard_role: login.dashboard_role,
    created_at: now,
    updated_at: now
  };
  await mutateStaffOpsState(supabase, (state) => {
    if (member.admin_user_id && state.staff_directory.some((m) => m.admin_user_id === member.admin_user_id)) {
      throw new Error("That login account is already linked to another staff directory profile.");
    }
    if (member.email && state.staff_directory.some((m) => normalizeDirectoryEmail(m.email) === normalizeDirectoryEmail(member.email))) {
      throw new Error("That email is already used by another staff directory profile.");
    }
    return createActivityLog({ ...state, staff_directory: sortNewest([member, ...state.staff_directory]) }, {
      activity_type: "staff_directory.created",
      title: `Added staff member: ${member.name}`,
      description: member.department,
      source_table: "staff_directory",
      source_id: member.id,
      created_by: actor
    });
  }, writeOptions);
  return member;
}

export async function updateStaffDirectoryMember(
  supabase: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  actor: string | null,
  actorAdminId?: string | null,
  writeOptions?: StaffOpsWriteOptions,
  loginActor?: DirectoryLoginActor
) {
  validateStaffDirectoryFields(patch, { partial: true });
  const now = nowIso();
  const preState = await loadState(supabase);
  const existing = preState.staff_directory.find((member) => member.id === id);
  if (!existing) throw new Error("Staff member not found.");

  const nextName = patch.name !== undefined ? cleanString(patch.name) : existing.name;
  const nextEmail = patch.email !== undefined ? optionalString(patch.email) : existing.email;
  const nextDashboardRole =
    patch.dashboard_role !== undefined ? ((patch.dashboard_role as AdminUserRole | null) ?? null) : existing.dashboard_role;
  const nextDepartment =
    patch.department !== undefined
      ? cleanString(patch.department, departmentForDashboardRole(nextDashboardRole) ?? existing.department)
      : departmentForDashboardRole(nextDashboardRole) ?? existing.department;

  await assertDirectoryLoginChange(supabase, loginActor, actorAdminId, {
    email: nextEmail,
    admin_user_id: existing.admin_user_id,
    dashboard_role: nextDashboardRole,
    department: nextDepartment,
    temp_password: optionalString(patch.temp_password),
    confirm_password: optionalString(patch.confirm_password)
  });
  const login = await syncStaffDirectoryLoginAccount(
    supabase,
    {
      name: nextName,
      email: nextEmail,
      admin_user_id: existing.admin_user_id,
      dashboard_role: nextDashboardRole,
      department: nextDepartment,
      temp_password: optionalString(patch.temp_password),
      confirm_password: optionalString(patch.confirm_password)
    },
    actorAdminId ?? null
  );

  let updatedRecord!: StaffDirectoryMember;
  await mutateStaffOpsState(supabase, (state) => {
    const row = state.staff_directory.find((member) => member.id === id);
    if (!row) throw new Error("Staff member not found.");
    // Rebase on the freshest row: fields absent from this patch keep their latest saved values.
    const rebasedName = patch.name !== undefined ? cleanString(patch.name) : row.name;
    const rebasedEmail = patch.email !== undefined ? optionalString(patch.email) : row.email;
    const rebasedRole = patch.dashboard_role !== undefined ? ((patch.dashboard_role as AdminUserRole | null) ?? null) : row.dashboard_role;
    const rebasedDepartment = patch.department !== undefined
      ? cleanString(patch.department, departmentForDashboardRole(rebasedRole) ?? row.department)
      : patch.dashboard_role !== undefined ? departmentForDashboardRole(rebasedRole) ?? row.department : row.department;
    if (login.admin_user_id && state.staff_directory.some((m) => m.id !== id && m.admin_user_id === login.admin_user_id)) {
      throw new Error("That login account is already linked to another staff directory profile.");
    }
    if (rebasedEmail && state.staff_directory.some((m) => m.id !== id && normalizeDirectoryEmail(m.email) === normalizeDirectoryEmail(rebasedEmail))) {
      throw new Error("That email is already used by another staff directory profile.");
    }
    const updated: StaffDirectoryMember = {
      ...row,
      name: rebasedName,
      role: patch.role !== undefined ? optionalString(patch.role) : row.role,
      department: rebasedDepartment,
      email: rebasedEmail,
      phone: patch.phone !== undefined ? optionalString(patch.phone) : row.phone,
      status: patch.status === "Inactive" ? "Inactive" : patch.status === "Active" ? "Active" : row.status,
      notes: patch.notes !== undefined ? optionalString(patch.notes) : row.notes,
      checklist_items:
        patch.checklist_items !== undefined ? normalizeChecklistItems(patch.checklist_items) : row.checklist_items ?? null,
      admin_user_id: login.admin_user_id,
      dashboard_role: login.dashboard_role,
      updated_at: now
    };
    if (!updated.name) throw new Error("Staff member name is required.");
    updatedRecord = updated;
    const updatedState: StaffOpsState = {
      ...state,
      staff_directory: state.staff_directory.map((member) => (member.id === id ? updated : member))
    };
    return createActivityLog(updatedState, {
      activity_type: "staff_directory.updated",
      title: `Updated staff member: ${updated.name}`,
      description: updated.status,
      source_table: "staff_directory",
      source_id: updated.id,
      created_by: actor
    });
  }, writeOptions);
  return updatedRecord;
}

export async function deleteStaffDirectoryMember(
  supabase: SupabaseClient,
  id: string,
  actor: string | null,
  writeOptions?: StaffOpsWriteOptions,
  loginActor?: DirectoryLoginActor
) {
  const preState = await loadState(supabase);
  const existing = preState.staff_directory.find((member) => member.id === id);
  if (!existing) throw new Error("Staff member not found.");
  const deleteError = await directoryLoginDeleteError(
    supabase,
    loginActor ?? { adminUserId: null, legacyRole: null, email: null },
    { email: existing.email, admin_user_id: existing.admin_user_id }
  );
  if (deleteError) throw new StaffOpsAuthorizationError(deleteError);

  await mutateStaffOpsState(supabase, (state) => {
    const row = state.staff_directory.find((member) => member.id === id);
    if (!row) throw new Error("Staff member not found.");
    return createActivityLog(
      { ...state, staff_directory: state.staff_directory.filter((member) => member.id !== id) },
      {
        activity_type: "staff_directory.deleted",
        title: `Deleted staff member: ${row.name}`,
        description: row.department,
        source_table: "staff_directory",
        source_id: row.id,
        created_by: actor
      }
    );
  }, writeOptions);

  // Only after the directory row is durably removed, free the dashboard login
  // (existing behaviour). If this fails the orphan login can be reclaimed on re-add.
  if (existing.admin_user_id && isAdminUserUuid(existing.admin_user_id)) {
    try {
      await deleteAdminUser(supabase, existing.admin_user_id);
    } catch {
      // Fall through to email-based cleanup below.
    }
  }
  if (existing.email) {
    await deleteAdminUserByEmail(supabase, existing.email);
  }
}

export type StaffDirectoryReconciliationPreview = {
  revision: number;
  report: StaffDirectoryReconciliationReport;
};

async function loadDirectoryAccounts(supabase: SupabaseClient): Promise<DirectoryAccountInput[]> {
  const users = await listAdminUsers(supabase);
  return users.map((u) => ({ id: u.id, full_name: u.full_name, email: u.email, role: u.role, status: u.status }));
}

/** Dry-run only: reads directory + accounts, writes nothing. */
export async function previewStaffDirectoryReconciliation(
  supabase: SupabaseClient
): Promise<StaffDirectoryReconciliationPreview> {
  const [state, accounts] = await Promise.all([loadState(supabase), loadDirectoryAccounts(supabase)]);
  const parsed = parseState(state);
  return { revision: parsed._revision ?? 0, report: buildStaffDirectoryReconciliationReport(parsed.staff_directory, accounts) };
}

/**
 * Apply only unambiguous additions/links from a fresh report, rebased inside
 * the CAS mutate. Never creates logins, changes roles/status, or deletes profiles.
 */
export async function applyStaffDirectoryReconciliation(
  supabase: SupabaseClient,
  actor: string | null,
  options?: StaffOpsWriteOptions & { approvedAccountIds?: string[] | null }
) {
  const accounts = await loadDirectoryAccounts(supabase);
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const approved = options?.approvedAccountIds ? new Set(options.approvedAccountIds) : null;
  let applied: ReturnType<typeof applyReconciliationToDirectory> | null = null;
  let freshReport: StaffDirectoryReconciliationReport | null = null;
  const nextState = await mutateStaffOpsState(supabase, (state) => {
    freshReport = buildStaffDirectoryReconciliationReport(state.staff_directory, accounts);
    applied = applyReconciliationToDirectory(state.staff_directory, freshReport, accountsById, {
      approvedAccountIds: approved,
      now: nowIso(),
      newId
    });
    if (!applied.appliedAdditions.length && !applied.appliedLinks.length) return state;
    let next: StaffOpsState = { ...state, staff_directory: applied.directory };
    for (const link of applied.appliedLinks) {
      next = createActivityLog(next, {
        activity_type: "staff_directory.linked",
        title: `Linked staff profile: ${link.name}`,
        description: `Reconciliation linked login ${link.email} without changing account role, status, or credentials.`,
        source_table: "staff_directory",
        source_id: link.memberId,
        created_by: actor
      });
    }
    for (const addition of applied.appliedAdditions) {
      next = createActivityLog(next, {
        activity_type: "staff_directory.created",
        title: `Added staff member: ${addition.name}`,
        description: `Reconciliation added profile for existing login ${addition.email}; no login was created.`,
        source_table: "staff_directory",
        source_id: addition.accountId,
        created_by: actor
      });
    }
    return createActivityLog(next, {
      activity_type: "staff_directory.reconciliation_applied",
      title: `Staff directory reconciliation applied: ${applied.appliedAdditions.length} added, ${applied.appliedLinks.length} linked`,
      description: `Flagged for review: ${freshReport.flagged.length}. Skipped: ${applied.skippedAccountIds.length}.`,
      source_table: "staff_directory",
      source_id: null,
      created_by: actor
    });
  }, options);
  const appliedResult = applied as ReturnType<typeof applyReconciliationToDirectory> | null;
  return {
    revision: nextState._revision ?? 0,
    report: freshReport,
    appliedAdditions: appliedResult?.appliedAdditions ?? [],
    appliedLinks: appliedResult?.appliedLinks ?? [],
    skippedAccountIds: appliedResult?.skippedAccountIds ?? [],
    directoryCount: nextState.staff_directory.length
  };
}

export async function markStaffNotificationRead(
  supabase: SupabaseClient,
  notificationId: string,
  readerKey: string,
  session?: { email?: string | null; adminUserId?: string | null; role?: string | null },
  writeOptions?: StaffOpsWriteOptions
) {
  let found: StaffNotification | null = null;
  await mutateStaffOpsState(supabase, (state) => {
    if (session && !sessionCanAccessNotification(state, notificationId, session)) {
      throw new Error("Notification not found.");
    }
    const next = markNotificationRead(state, notificationId, readerKey);
    found = next.notifications.find((notification) => notification.id === notificationId) ?? null;
    return next;
  }, writeOptions);
  return found;
}

export async function markAllStaffNotificationsRead(
  supabase: SupabaseClient,
  readerKey: string,
  session: { email?: string | null; adminUserId?: string | null; role?: string | null },
  writeOptions?: StaffOpsWriteOptions
) {
  return mutateStaffOpsState(supabase, (state) => markAllNotificationsRead(state, readerKey, session), writeOptions);
}

export async function clearStaffInboxNotifications(
  supabase: SupabaseClient,
  readerKey: string,
  session: { email?: string | null; adminUserId?: string | null; role?: string | null },
  writeOptions?: StaffOpsWriteOptions
) {
  return mutateStaffOpsState(
    supabase,
    (state) => clearInboxNotificationsKeepingAssigned(state, readerKey, session),
    writeOptions
  );
}
