import assert from "node:assert/strict";
import { ADMIN_SESSION_COOKIE } from "../lib/admin/session-constants";
import { createAdminSessionToken, type AdminSession } from "../lib/admin/session";
import { canReviewTlCare, canViewTlCare } from "../lib/tl-digi-board/access";
import { GET, POST } from "../app/api/boards/tl-alerts-reminders/route";
import { GET as scheduled } from "../app/api/cron/tl-digi-board-sync/route";
import { GET as history } from "../app/api/boards/tl-alerts-reminders/history/route";

async function main() {
  process.env.ADMIN_SESSION_SECRET = "team-lead-regression-test-key";
  const role = (name: string): AdminSession => ({ email: "test@example.invalid", role: name });
  const url = "https://staff.example.invalid/api/boards/tl-alerts-reminders";
  const request = (method: string, session?: AdminSession) => new Request(url, {
    method,
    headers: session ? { cookie: ADMIN_SESSION_COOKIE + "=" + createAdminSessionToken(session) } : {}
  });
  assert.equal((await GET(request("GET"))).status, 401);
  assert.equal((await GET(request("GET", role("marketing")))).status, 403);
  assert.equal((await GET(request("GET", role("lobby")))).status, 403);
  assert.equal((await POST(request("POST", role("team_leader")))).status, 403);
  assert.equal((await history(request("GET", role("team_leader")))).status, 403);
  assert.equal(canViewTlCare(role("team_leader")), true);
  assert.equal(canReviewTlCare(role("owner_admin")), true);
  assert.equal(canViewTlCare({ ...role("owner_admin"), isDemo: true }), false);
  assert.equal(canReviewTlCare({ ...role("owner_admin"), impersonatorEmail: "test@example.invalid" }), false);
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.TL_CARE_SYNC_ONLY = "false";
  const scheduleUrl = "https://staff.example.invalid/api/cron/tl-digi-board-sync";
  assert.equal((await scheduled(new Request(scheduleUrl))).status, 401);
  const disabled = await scheduled(new Request(scheduleUrl, {
    headers: { authorization: "Bearer " + process.env.CRON_SECRET }
  }));
  assert.deepEqual(await disabled.json(), { ok: true, disabled: true });
  console.log("test-tl-care-access: ok");
}

void main();
