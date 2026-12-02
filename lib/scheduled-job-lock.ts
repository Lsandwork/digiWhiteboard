import { getServiceSupabase } from "@/lib/supabase/server";

const STALE_LOCK_MS = 2 * 60 * 1000;

export type LockClaim = { claimed: true; token: string } | { claimed: false };

type LockRow = { locked_at: string; finished_at: string | null };

function lockToken(jobId: string, slot: string) {
  return `${jobId}:${slot}`;
}

/**
 * Decide whether this tick may run. A job runs only after the lock row is
 * inserted or a stale row is updated. Any other insert failure, including a
 * missing scheduled_job_locks table (migration 119), refuses the tick.
 * On unique violation 23505, steal only when locked_at is stale and the
 * follow-up read succeeded. A finished slot is not stolen.
 */
export function resolveLockClaim(input: {
  insertErrorCode: string | null;
  readFailed: boolean;
  existing: LockRow | null;
  stealPersisted: boolean;
  now: number;
}): LockClaim {
  if (input.insertErrorCode == null) return { claimed: true, token: "inserted" };
  if (input.insertErrorCode !== "23505") return { claimed: false };
  if (input.readFailed || !input.existing) return { claimed: false };
  if (input.existing.finished_at) return { claimed: false };
  const age = input.now - new Date(input.existing.locked_at).getTime();
  if (!Number.isFinite(age) || age < STALE_LOCK_MS) return { claimed: false };
  if (!input.stealPersisted) return { claimed: false };
  return { claimed: true, token: "stolen" };
}

export function scheduledJobMayRun(claim: { claimed: boolean }) {
  return claim.claimed;
}

export async function claimScheduledJobLock(jobId: string, slot: string, now = Date.now()): Promise<LockClaim> {
  const supabase = getServiceSupabase({ timeoutMs: 4_000 });
  const lockedAt = new Date(now).toISOString();
  const inserted = await supabase
    .from("scheduled_job_locks")
    .insert({ job_id: jobId, slot_key: slot, locked_at: lockedAt, status: "running" })
    .select("job_id")
    .maybeSingle();

  if (!inserted.error) return { claimed: true, token: lockToken(jobId, slot) };
  const insertErrorCode = inserted.error.code ?? "unknown";
  if (insertErrorCode !== "23505") {
    return resolveLockClaim({ insertErrorCode, readFailed: false, existing: null, stealPersisted: false, now });
  }

  const existing = await supabase
    .from("scheduled_job_locks")
    .select("locked_at, finished_at")
    .eq("job_id", jobId)
    .eq("slot_key", slot)
    .maybeSingle();
  const row = (existing.data as LockRow | null) ?? null;
  const readFailed = Boolean(existing.error) || !row;
  const preview = resolveLockClaim({
    insertErrorCode,
    readFailed,
    existing: row,
    stealPersisted: true,
    now
  });
  if (!preview.claimed || !row) return { claimed: false };

  const stolen = await supabase
    .from("scheduled_job_locks")
    .update({ locked_at: lockedAt, status: "running", finished_at: null, detail: "Stole a stale lock." })
    .eq("job_id", jobId)
    .eq("slot_key", slot)
    .eq("locked_at", row.locked_at)
    .is("finished_at", null)
    .select("job_id")
    .maybeSingle();
  const decision = resolveLockClaim({
    insertErrorCode,
    readFailed: false,
    existing: row,
    stealPersisted: Boolean(stolen.data) && !stolen.error,
    now
  });
  if (!decision.claimed) return { claimed: false };
  return { claimed: true, token: lockToken(jobId, slot) };
}

export async function finishScheduledJobLock(jobId: string, slot: string, status: "completed" | "failed", detail: string) {
  const supabase = getServiceSupabase({ timeoutMs: 4_000 });
  await supabase
    .from("scheduled_job_locks")
    .update({ status, finished_at: new Date().toISOString(), detail: detail.slice(0, 300) })
    .eq("job_id", jobId)
    .eq("slot_key", slot);
}
