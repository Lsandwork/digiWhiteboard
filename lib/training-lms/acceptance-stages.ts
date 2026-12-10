/**
 * Multi-stage production acceptance ordering for Training LMS (v73+).
 *
 * Destructive QA cleanup (disable temporary staff user, archive temp module) must run only
 * after the staff acceptance stage completes. Running cleanup in an earlier stage's `finally`
 * block leaves the QA account inactive and breaks staff Playwright login.
 */

export const TRAINING_LMS_ACCEPTANCE_STAGES = [
  "super_admin_browser",
  "staff_playwright",
  "qa_cleanup"
] as const;

export type TrainingLmsAcceptanceStage = (typeof TRAINING_LMS_ACCEPTANCE_STAGES)[number];

export type TrainingLmsAcceptanceProgress = {
  /** Set true only after staff APIs/UI acceptance finishes successfully. */
  staffStageComplete: boolean;
};

/** Destructive QA teardown is allowed only after {@link TrainingLmsAcceptanceProgress.staffStageComplete}. */
export function canRunDestructiveQaCleanup(progress: TrainingLmsAcceptanceProgress): boolean {
  return progress.staffStageComplete === true;
}

export function assertDestructiveQaCleanupAllowed(
  progress: TrainingLmsAcceptanceProgress,
  context = "training-lms acceptance cleanup"
): void {
  if (!canRunDestructiveQaCleanup(progress)) {
    throw new Error(
      `${context}: destructive QA cleanup blocked until staff acceptance stage completes (staffStageComplete)`
    );
  }
}

/** Runner filenames that may perform destructive QA cleanup (staff-resume cleanup phase only). */
export const TRAINING_LMS_ACCEPTANCE_CLEANUP_RUNNER_BASENAMES = new Set([
  "v73-pw-staff-resume.mjs",
  "v73-pw-staff-resume.js"
]);

/** Super Admin browser runner must not teardown QA fixtures before staff stage. */
export const TRAINING_LMS_ACCEPTANCE_NO_EARLY_CLEANUP_BASENAMES = new Set([
  "v73-pw-browser-run.js",
  "v73-pw-browser-run.mjs",
  "v73-pw-acceptance.mjs",
  "v73-pw-acceptance.js"
]);

const DESTRUCTIVE_CLEANUP_SIGNAL =
  /(?:disable(?:Qa|Temp)?(?:Staff)?User|archive(?:Qa)?Module|status:\s*["']inactive["']|archiveStatus)/i;

const FINALLY_BLOCK = /\bfinally\s*\{[\s\S]*?\}/g;

const STAFF_STAGE_GUARD =
  /staffStageComplete|canRunDestructiveQaCleanup|assertDestructiveQaCleanupAllowed|runAcceptanceCleanupPhase/i;

export type AcceptanceRunnerAuditOptions = {
  basename: string;
};

/**
 * Static guard for committed Playwright acceptance runners. Throws when a `finally` block
 * appears to run destructive QA cleanup without a staff-stage completion guard.
 */
export function auditAcceptanceRunnerSource(source: string, options: AcceptanceRunnerAuditOptions): void {
  const { basename } = options;

  if (TRAINING_LMS_ACCEPTANCE_NO_EARLY_CLEANUP_BASENAMES.has(basename)) {
    for (const block of source.matchAll(FINALLY_BLOCK)) {
      const finallyBody = block[0] ?? "";
      if (DESTRUCTIVE_CLEANUP_SIGNAL.test(finallyBody)) {
        throw new Error(
          `${basename}: destructive QA cleanup must not run in a finally block before staff acceptance; defer to staff-resume cleanup phase`
        );
      }
    }
    return;
  }

  if (!TRAINING_LMS_ACCEPTANCE_CLEANUP_RUNNER_BASENAMES.has(basename)) {
    return;
  }

  for (const block of source.matchAll(FINALLY_BLOCK)) {
    const finallyBody = block[0] ?? "";
    if (!DESTRUCTIVE_CLEANUP_SIGNAL.test(finallyBody)) {
      continue;
    }
    if (!STAFF_STAGE_GUARD.test(finallyBody)) {
      throw new Error(
        `${basename}: finally block runs destructive QA cleanup without staffStageComplete (or equivalent) guard`
      );
    }
  }
}