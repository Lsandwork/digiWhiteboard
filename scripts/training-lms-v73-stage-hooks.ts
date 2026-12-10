/**
 * Stage hooks for v73 Playwright acceptance. Live implementations are placeholders until
 * Mac browser credentials are wired; dry-run satisfies CI and local guard tests.
 */

export type V73StageOptions = {
  dryRun: boolean;
};

export async function runV73SuperAdminBrowserStage(options: V73StageOptions): Promise<void> {
  if (options.dryRun) {
    console.log("[v73] super_admin_browser: dry-run (upload, publish, create QA staff user — no API)");
    return;
  }
  throw new Error(
    "Live super_admin_browser requires owner-authorized Playwright profile; use --dry-run in CI or wire live hooks locally"
  );
}

export async function runV73StaffPlaywrightStage(options: V73StageOptions): Promise<void> {
  if (options.dryRun) {
    console.log("[v73] staff_playwright: dry-run (login, checkpoints, complete — no API)");
    return;
  }
  throw new Error(
    "Live staff_playwright requires owner-authorized Playwright profile; use --dry-run in CI or wire live hooks locally"
  );
}