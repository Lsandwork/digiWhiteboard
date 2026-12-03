import { getServiceSupabase } from "@/lib/supabase/server";

const LOCK_TIMEOUT_MS = 4_000;

export async function readCustomerJobsCutoff(): Promise<string | null> {
  try {
    const supabase = getServiceSupabase({ timeoutMs: LOCK_TIMEOUT_MS });
    const { data, error } = await supabase
      .from("scheduler_activation")
      .select("customer_jobs_eligible_after")
      .eq("id", "default")
      .maybeSingle();
    if (error || !data) return null;
    const value = data.customer_jobs_eligible_after;
    return typeof value === "string" && value ? value : null;
  } catch {
    return null;
  }
}

/** False on conflict, a missing migration, or any other error. The job does not run. */
export async function claimSchedulerExecution(input: {
  idempotencyKey: string;
  jobId: string;
  slotKey: string;
  deadlineAt: string;
}): Promise<boolean> {
  try {
    const supabase = getServiceSupabase({ timeoutMs: LOCK_TIMEOUT_MS });
    const { data, error } = await supabase.rpc("claim_scheduler_execution", {
      p_idempotency_key: input.idempotencyKey,
      p_job_id: input.jobId,
      p_slot_key: input.slotKey,
      p_deadline_at: input.deadlineAt
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function finishSchedulerExecution(
  idempotencyKey: string,
  status: "completed" | "failed",
  detail: string
): Promise<void> {
  try {
    const supabase = getServiceSupabase({ timeoutMs: LOCK_TIMEOUT_MS });
    await supabase.rpc("finish_scheduler_execution", {
      p_idempotency_key: idempotencyKey,
      p_status: status,
      p_detail: detail.slice(0, 200)
    });
  } catch {
    // The row stays running until its deadline. The same key is not claimed again.
  }
}
