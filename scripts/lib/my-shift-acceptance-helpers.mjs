/**
 * Shared helpers for My Shift V2 preview acceptance (PR #454).
 */

export const KPI_DEFS = [
  { key: "dogs", label: "Dogs Onsite", field: "dogsOnSite" },
  { key: "boarding", label: "Overnight Stays", field: "boardingStays" },
  { key: "taxi", label: "Taxi Runs Active", field: "taxiRuns" },
  { key: "classes", label: "Classes Today", field: "classesToday" },
  { key: "grooming", label: "Grooming Appts", field: "groomingAppts" }
];

export const QUICK_ACTION_WORKFLOWS = [
  { label: "Log Care", tab: "ops_command_center", bodyPattern: /operations command center|command center|my shift/i },
  { label: "Body Checks", tab: "body_checks", bodyPattern: /body check/i },
  { label: "Assign Task", tab: "user_interactions", bodyPattern: /interaction|assign|task/i },
  { label: "Yard Rotation", tab: "yard_push_notices", bodyPattern: /yard|rotation|push notice/i },
  { label: "Post Notice", tab: "push_notices", bodyPattern: /push notice|notice/i },
  { label: "Report Incident", tab: "track_incidents", bodyPattern: /incident/i },
  { label: "End of Shift", tab: "crossover_communication", bodyPattern: /crossover|team log|shift/i }
];

export function decodeSessionRole(cookieValue) {
  try {
    const payload = cookieValue.split(".")[0];
    const json = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return json.role ?? null;
  } catch {
    return null;
  }
}

export function parseUiKpis(pageText, kpiLocatorText) {
  const map = {};
  for (const def of KPI_DEFS) {
    const re = new RegExp(`${def.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\d]*(\\d+)`, "i");
    const m = kpiLocatorText.match(re);
    if (m) map[def.key] = Number(m[1]);
  }
  return map;
}

export async function scrapeKpisFromDom(page) {
  const out = {};
  for (const def of KPI_DEFS) {
    const btn = page.getByRole("button", { name: new RegExp(`^${def.label}:`) });
    if ((await btn.count()) === 0) continue;
    const name = await btn.first().getAttribute("aria-label");
    const m = name?.match(/:\s*(\d+)/);
    if (m) out[def.key] = Number(m[1]);
  }
  return out;
}

export function reconcileKpis(ui, facilityPulse, liveFloor) {
  const rows = [];
  let pass = true;
  for (const def of KPI_DEFS) {
    const expected = facilityPulse?.[def.field];
    const uiVal = ui[def.key];
    const ok = typeof expected === "number" && typeof uiVal === "number" && expected === uiVal;
    if (!ok) pass = false;
    rows.push({ key: def.key, label: def.label, api: expected, ui: uiVal, pass: ok });
  }
  let liveFloorNote = null;
  if (liveFloor?.onSite) {
    const onSite = liveFloor.onSite.length;
    liveFloorNote = {
      onSite,
      boarding: liveFloor.onSiteByCategory?.boarding,
      grooming: liveFloor.onSiteByCategory?.grooming,
      training: liveFloor.onSiteByCategory?.training,
      dogsTodayPulse: facilityPulse?.dogsToday,
      dogsOnSiteMatchesFloor: onSite > 0 ? facilityPulse?.dogsOnSite === onSite : null,
      dogsTodayThroughput:
        onSite > 0
          ? facilityPulse?.dogsToday ===
            onSite + (liveFloor.leftToday ?? 0) + (liveFloor.arrivalsExpected?.length ?? 0) + (liveFloor.lateArrivals?.length ?? 0)
          : null
    };
    if (liveFloorNote.dogsOnSiteMatchesFloor === false) pass = false;
  }
  return { pass, rows, liveFloorNote };
}

export function reconcileMedications(apiRows, careText) {
  if (!apiRows?.length) {
    return { pass: true, note: "no_api_rows", sample: null };
  }
  const sample = apiRows[0];
  const dogVisible = careText.includes(sample.dogName);
  const medVisible = careText.includes(sample.medicationName);
  const overdueLabels = apiRows.filter((r) => r.status === "overdue" || r.status === "due_now");
  const dueNowInUi = (careText.match(/due now/gi) ?? []).length;
  const pass = dogVisible && medVisible && dueNowInUi >= Math.min(1, overdueLabels.length);
  return { pass, sample: { dog: sample.dogName, med: sample.medicationName, overdueCount: overdueLabels.length, dueNowInUi } };
}

export async function verifyQuickActionGridHead(page) {
  const loc = page.locator(".myshift-actions--v2").first();
  if ((await loc.count()) === 0) return { pass: false, reason: "missing_v2_grid" };
  const cols = await loc.evaluate((el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length);
  return { pass: cols === 3, columns: cols };
}