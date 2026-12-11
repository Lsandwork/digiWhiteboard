/**
 * Training LMS security spot checks (no secrets). Verifies preview path isolation from staff session APIs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const http = readFileSync(join(process.cwd(), "lib/training-lms/http.ts"), "utf8");
const service = readFileSync(join(process.cwd(), "lib/training-lms/service.ts"), "utf8");

assert.match(http, /management_preview_playback/, "management preview action must exist");
assert.doesNotMatch(
  http.slice(http.indexOf("management_preview_playback"), http.indexOf("management_preview_playback") + 800),
  /start_session|trainingComplete|trainingCheckpoint/
);

assert.match(service, /trainingManagementPreviewPlayback/);
assert.doesNotMatch(
  service.slice(service.indexOf("trainingManagementPreviewPlayback"), service.indexOf("trainingManagementPreviewPlayback") + 2500),
  /training_lms_playback_sessions|training_lms_completions/
);

async function main() {
  const site = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";
  async function curlStatus(path: string, init?: RequestInit) {
    const response = await fetch(`${site}${path}`, { ...init, redirect: "manual" });
    return response.status;
  }

  const unauthManage = await curlStatus("/api/admin/training-lms?view=manage");
  assert.equal(unauthManage, 401, "manage list must be 401 without session");

  const unauthPreview = await curlStatus("/api/admin/training-lms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "management_preview_playback", moduleId: "00000000-0000-0000-0000-000000000001" })
  });
  assert.equal(unauthPreview, 401, "management preview must be 401 without session");

  const unauthExport = await curlStatus("/api/admin/training-lms?view=export");
  assert.equal(unauthExport, 401, "export must be 401 without session");

  console.log(`test-training-lms-engagement-security: ok (${site})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});