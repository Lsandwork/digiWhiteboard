import { listRecentShiftHandoffs } from "@/lib/ops-command-center/overnight-handoff";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export type ModuleFreshness = {
  module: string;
  lastEventAt: string | null;
  openCount: number | null;
  staleWarning: string | null;
  loadError: string | null;
};

const DAY_MS = 86_400_000;

function ageDays(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.floor((Date.now() - t) / DAY_MS);
}

function staleLabel(module: string, iso: string | null, thresholdDays: number, note: string): string | null {
  const days = ageDays(iso);
  if (days == null) return `${module}: no events recorded in RuffOps read path. ${note}`;
  if (days > thresholdDays) {
    return `${module}: last event ${iso} (${days}d ago) — ${note}`;
  }
  return null;
}

/** Read-only module timestamps for UI/email; never implies missed care. */
export async function loadModuleFreshness(supabase: SupabaseClient): Promise<ModuleFreshness[]> {
  const out: ModuleFreshness[] = [];

  const body = await supabase
    .from("body_check_reports")
    .select("inspected_at")
    .order("inspected_at", { ascending: false })
    .limit(1);
  const bodyLast = body.data?.[0]?.inspected_at ?? null;
  out.push({
    module: "body_checks",
    lastEventAt: bodyLast,
    openCount: null,
    staleWarning: staleLabel(
      "Body checks",
      bodyLast,
      21,
      "freshness warning only — not evidence of missed care."
    ),
    loadError: body.error?.message ?? null
  });

  const requiredBody = await supabase
    .from("body_check_reports")
    .select("id", { count: "exact", head: true })
    .eq("follow_up_status", "required");
  if (!requiredBody.error) {
    const row = out.find((m) => m.module === "body_checks");
    if (row) row.openCount = requiredBody.count ?? 0;
  }

  const handoffs = await listRecentShiftHandoffs(1);
  const handoffLast = handoffs[0]?.created_at ? String(handoffs[0].created_at) : null;
  out.push({
    module: "shift_handoffs",
    lastEventAt: handoffLast,
    openCount: handoffs.length,
    staleWarning: staleLabel(
      "Shift handoffs",
      handoffLast,
      14,
      "module may be lightly used; verify Team Log for operational notes."
    ),
    loadError: null
  });

  const incidents = await supabase
    .from("track_incidents")
    .select("created_at, status")
    .order("created_at", { ascending: false })
    .limit(100);
  const openIncidents =
    incidents.data?.filter((r) => {
      const s = String(r.status ?? "").toLowerCase();
      return s !== "resolved" && s !== "closed" && s !== "archived";
    }) ?? [];
  const incLast = incidents.data?.[0]?.created_at ?? null;
  out.push({
    module: "track_incidents",
    lastEventAt: incLast,
    openCount: openIncidents.length,
    staleWarning: staleLabel("Dog-safety / track incidents", incLast, 60, "verify active incidents in admin UI."),
    loadError: incidents.error?.message ?? null
  });

  const tlSetting = await supabase
    .from("admin_setting_entries")
    .select("updated_at, value")
    .eq("setting_key", "tl_digi_board_snapshot")
    .maybeSingle();
  let medFeedLast: string | null = null;
  const raw = tlSetting.data?.value;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const meta = (raw as { meta?: Record<string, unknown> }).meta;
    const syncAt =
      typeof meta?.lastSuccessfulSyncAt === "string"
        ? meta.lastSuccessfulSyncAt
        : typeof meta?.lastAttemptAt === "string"
          ? meta.lastAttemptAt
          : null;
    medFeedLast = syncAt;
  }
  if (!medFeedLast) medFeedLast = tlSetting.data?.updated_at ?? null;
  out.push({
    module: "med_feed_board_snapshot",
    lastEventAt: medFeedLast,
    openCount: null,
    staleWarning: staleLabel(
      "Medication/feeding TL digi snapshot (lastSuccessfulSyncAt)",
      medFeedLast,
      30,
      "STALE DISPLAY — do not infer missed medications or feeds from this snapshot."
    ),
    loadError: tlSetting.error?.message ?? null
  });

  return out;
}