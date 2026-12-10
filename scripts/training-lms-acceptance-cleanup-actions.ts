/**
 * Pluggable destructive QA cleanup hooks for Training LMS acceptance runners.
 * Production runners pass real API clients; tests and --dry-run use no-op or log stubs.
 */
import type { DestructiveQaCleanupActions } from "../lib/training-lms/acceptance-stages";

export function createDryRunDestructiveQaCleanupActions(log: (line: string) => void = console.log): DestructiveQaCleanupActions {
  return {
    async disableQaStaffUser() {
      log("[dry-run] disableQaStaffUser");
    },
    async archiveQaModule() {
      log("[dry-run] archiveQaModule");
    }
  };
}

export function createRecordingDestructiveQaCleanupActions(
  calls: string[]
): DestructiveQaCleanupActions {
  return {
    async disableQaStaffUser() {
      calls.push("disableQaStaffUser");
    },
    async archiveQaModule() {
      calls.push("archiveQaModule");
    }
  };
}