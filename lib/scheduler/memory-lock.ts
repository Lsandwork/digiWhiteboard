export type MemoryLockRow = {
  idempotencyKey: string;
  jobId: string;
  status: "running" | "completed" | "failed";
  deadlineMs: number;
};

/**
 * Same rules as claim_scheduler_execution: one live run per job, one row per
 * idempotency key, and a finished key is never started again. An expired
 * running row is marked failed in place. It is not deleted and not requeued.
 */
export function claimMemoryLock(
  store: MemoryLockRow[],
  input: { idempotencyKey: string; jobId: string; nowMs: number; deadlineMs: number }
): boolean {
  for (const row of store) {
    if (row.jobId === input.jobId && row.status === "running" && row.deadlineMs <= input.nowMs) {
      row.status = "failed";
    }
  }
  if (store.some((row) => row.idempotencyKey === input.idempotencyKey)) return false;
  if (store.some((row) => row.jobId === input.jobId && row.status === "running")) return false;
  store.push({
    idempotencyKey: input.idempotencyKey,
    jobId: input.jobId,
    status: "running",
    deadlineMs: input.deadlineMs
  });
  return true;
}
