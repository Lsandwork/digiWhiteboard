/**
 * Compact operational projection for intelligence tools.
 * Reads Supabase caches / board tables only — never triggers Gingr HTTP or OCC live-floor loaders.
 */

import { loadLatestGingrWebhookEvent } from "@/lib/gingr-webhook-latest";
import { evaluateGingrHealth } from "@/lib/ops-command-center/gingr-health";
import {
  loadAdminBoardLanes,
  loadStaffOpsFeed,
  type OpsWorkItem
} from "@/lib/ops-command-center/adapters/staff-ops-feed";
import { loadCachedMyShiftFacilityFeed } from "@/lib/ops-command-center/my-shift-facility-feed";
import { getOrLoadTtlCache } from "@/lib/server-ttl-cache";
import { getServiceSupabase } from "@/lib/supabase/server";
import { pacificTodayKey } from "@/lib/user-interactions/pacific";

export const INTEL_OPS_COMPACT_CACHE_KEY = "intelligence:ops-compact:v1";
export const INTEL_OPS_COMPACT_TTL_MS = 45_000;

export type IntelligenceOpsAttentionItem = {
  id: string;
  kind: string;
  severity: string;
  title: string;
  dogName: string | null;
  detail: string | null;
};

export type IntelligenceOpsCompact = {
  generatedAt: string;
  stale: boolean;
  pending: false;
  source: "db_cache_compact";
  gingrHealth: {
    status: "healthy" | "degraded" | "offline" | "unknown";
    label: string;
    detail: string | null;
  };
  staffOpsHealth: {
    status: "ok" | "degraded" | "error";
    detail: string | null;
  };
  shiftSummary: {
    dogsCheckingOut: number;
    dogsArriving: number;
    openWork: number;
    criticalAlerts: number;
    ownerFollowUps: number;
    dogsOnFloor: number;
  };
  liveCounts: Record<string, number>;
  boardCounts: {
    checkingIn: number;
    checkingOut: number;
    onsiteEstimate: number;
  };
  boardLanes: {
    arriving: Array<{ id: string; name: string }>;
    leaving: Array<{ id: string; name: string }>;
  };
  needsAttention: IntelligenceOpsAttentionItem[];
  openWork: OpsWorkItem[];
  facilityPulse: {
    dogsToday: number;
    boardingStays: number;
    taxiRuns: number;
    classesToday: number;
    groomingAppts: number;
  };
  teamOnShiftBusinessDate: string;
  facilityFeedSyncedAt: string | null;
};

function workToAttention(item: OpsWorkItem): IntelligenceOpsAttentionItem {
  return {
    id: item.id,
    kind: item.kind,
    severity: item.priority,
    title: item.title,
    dogName: item.dogName ?? null,
    detail: item.detail ?? null
  };
}

async function loadLastDogSeenAt(supabase: ReturnType<typeof getServiceSupabase>): Promise<{
  at: string | null;
  timedOut: boolean;
}> {
  try {
    const { data, error } = await supabase
      .from("live_transition_dogs")
      .select("last_seen_from_gingr_at")
      .not("last_seen_from_gingr_at", "is", null)
      .order("last_seen_from_gingr_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { at: null, timedOut: /timeout|abort/i.test(error.message) };
    return {
      at: data?.last_seen_from_gingr_at ? String(data.last_seen_from_gingr_at) : null,
      timedOut: false
    };
  } catch {
    return { at: null, timedOut: true };
  }
}

async function loadOnsiteEstimate(supabase: ReturnType<typeof getServiceSupabase>): Promise<number> {
  try {
    const { count, error } = await supabase
      .from("live_transition_dogs")
      .select("id", { count: "exact", head: true })
      .eq("hidden", false)
      .in("display_status", ["checked_in", "arrived", "yard", "break", "grooming", "training"]);
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

async function buildIntelligenceOpsCompact(): Promise<IntelligenceOpsCompact> {
  const supabase = getServiceSupabase({ timeoutMs: 8_000 });
  const businessDate = pacificTodayKey();

  const [lanes, staffFeed, facilityFeed, webhookLatest, lastDogSeen, onsiteEstimate] = await Promise.all([
    loadAdminBoardLanes(40, supabase).catch(() => ({ checking_in: [], checking_out: [] })),
    loadStaffOpsFeed(supabase).catch(() => ({
      followUpItems: [] as OpsWorkItem[],
      issueItems: [] as OpsWorkItem[],
      alertItems: [] as OpsWorkItem[],
      ownerFollowUpCount: 0,
      criticalPaymentCount: 0,
      openIssueCount: 0,
      feedHealth: "error" as const,
      feedDetail: "Staff ops feed could not be loaded."
    })),
    loadCachedMyShiftFacilityFeed(),
    loadLatestGingrWebhookEvent({ columns: "created_at" }),
    loadLastDogSeenAt(supabase),
    loadOnsiteEstimate(supabase)
  ]);

  const checkingIn = lanes.checking_in.length;
  const checkingOut = lanes.checking_out.length;
  const openWork = [...staffFeed.followUpItems, ...staffFeed.issueItems, ...staffFeed.alertItems];
  const needsAttention = openWork.slice(0, 40).map(workToAttention);

  const gingrHealth = evaluateGingrHealth({
    lastWebhookAt: webhookLatest.row?.created_at ?? null,
    lastDogSeenAt: lastDogSeen.at,
    probeTimedOut: webhookLatest.timedOut || lastDogSeen.timedOut
  });

  const stale =
    Boolean(webhookLatest.timedOut || lastDogSeen.timedOut) ||
    staffFeed.feedHealth !== "ok" ||
    !facilityFeed.syncedAt;

  const serviceCount = facilityFeed.services.length;
  const birthdayCount = facilityFeed.birthdays.length;

  return {
    generatedAt: new Date().toISOString(),
    stale,
    pending: false,
    source: "db_cache_compact",
    gingrHealth: {
      status: gingrHealth.status,
      label: gingrHealth.label,
      detail: gingrHealth.detail
    },
    staffOpsHealth: {
      status: staffFeed.feedHealth,
      detail: staffFeed.feedDetail
    },
    shiftSummary: {
      dogsCheckingOut: checkingOut,
      dogsArriving: checkingIn,
      openWork: openWork.length,
      criticalAlerts: staffFeed.criticalPaymentCount,
      ownerFollowUps: staffFeed.ownerFollowUpCount,
      dogsOnFloor: onsiteEstimate
    },
    liveCounts: {
      checking_in: checkingIn,
      checking_out: checkingOut,
      onsite_estimate: onsiteEstimate,
      facility_services: serviceCount,
      facility_birthdays: birthdayCount
    },
    boardCounts: {
      checkingIn,
      checkingOut,
      onsiteEstimate
    },
    boardLanes: {
      arriving: lanes.checking_in.map((dog) => ({ id: dog.id, name: dog.animal_name })),
      leaving: lanes.checking_out.map((dog) => ({ id: dog.id, name: dog.animal_name }))
    },
    needsAttention,
    openWork,
    facilityPulse: {
      dogsToday: onsiteEstimate + checkingIn,
      boardingStays: 0,
      taxiRuns: 0,
      classesToday: 0,
      groomingAppts: serviceCount
    },
    teamOnShiftBusinessDate: businessDate,
    facilityFeedSyncedAt: facilityFeed.syncedAt
  };
}

/** TTL-cached compact ops projection — no Gingr HTTP / no OCC live-floor loaders. */
export async function loadIntelligenceOpsCompact(): Promise<IntelligenceOpsCompact> {
  return getOrLoadTtlCache(INTEL_OPS_COMPACT_CACHE_KEY, INTEL_OPS_COMPACT_TTL_MS, buildIntelligenceOpsCompact);
}
