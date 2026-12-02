import { getServiceSupabase } from "@/lib/supabase/server";

const STALE_LOCK_MS = 2 * 60 * 1000;
const memoryLocks = new Map<string, number>();

type LockClaim = { claimed: true; token: string; persisted: boolean } | { claimed: false; persisted: boolean };

function memoryKey(jobId: string, slot: string) {
  return `${jobId}:${slot}`;
}

function claimMemory(jobId: string, slot: string, now: number): LockClaim {
  const key = memoryKey(jobId, slot);
  const lockedAt = memoryLocks.get(key);
  if (lockedAt != null && now - lockedAt < STALE_LOCK_MS) return { claimed: false, persisted: false };
  memoryLocks.set(key, now);
  return { claimed: true, token: key, persisted: false };
}

function isMissingRelation(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205" || Boolean(error?.message?.includes("scheduled_job_locks"));
}

/**
 * One slot per job per UTC minute. The table is optional until migration 118
 * is applied; without it, the isolate lock still stops a double dispatch
 * inside one Worker invocation.
 */
export async function claimScheduledJobLock(jobId: string, slot: string, now = Date.now()): Promise<LockClaim> {
  const supabase = getServiceSupabase({ timeoutMs: 4_000 });
  const lockedAt = new Date(now).toISOString();
  const inserted = await supabase
    .from("scheduled_job_locks")
    .insert({ job_id: jobId, slot_key: slot, locked_at: lockedAt, status: "running" })
    .select("job_id")
    .maybeSingle();

  if (!inserted.error) return { claimed: true, token: memoryKey(jobId, slot), persisted: true };
  if (isMissingRelation(inserted.error)) return claimMemory(jobId, slot, now);
  if (inserted.error.code !== "23505") return claimMemory(jobId, slot, now);

  const existing = await supabase
    .from("scheduled_job_locks")
    .select("locked_at, finished_at")
    .eq("job_id", jobId)
    .eq("slot_key", slot)
    .maybeSingle();
  if (existing.error || !existing.data) return { claimed: false, persisted: true };
  if (existing.data.finished_at) return { claimed: false, persisted: true };
  const age = now - new Date(String(existing.data.locked_at)).getTime();
  if (!Number.isFinite(age) || age < STALE_LOCK_MS) return { claimed: false, persisted: true };

  const stolen = await supabase
    .from("scheduled_job_locks")
    .update({ locked_at: lockedAt, status: "running", finished_at: null, detail: "Stole a stale lock." })
    .eq("job_id", jobId)
    .eq("slot_key", slot)
    .eq("locked_at", existing.data.locked_at)
    .select("job_id")
    .maybeSingle();
  if (stolen.data) return { claimed: true, token: memoryKey(jobId, slot), persisted: true };
  return { claimed: false, persisted: true };
}

export async function finishScheduledJobLock(jobId: string, slot: string, status: "completed" | "failed", detail: string) {
  memoryLocks.delete(memoryKey(jobId, slot));
  const supabase = getServiceSupabase({ timeoutMs: 4_000 });
  await supabase
    .from("scheduled_job_locks")
    .update({ status, finished_at: new Date().toISOString(), detail: detail.slice(0, 300) })
    .eq("job_id", jobId)
    .eq("slot_key", slot);
}
