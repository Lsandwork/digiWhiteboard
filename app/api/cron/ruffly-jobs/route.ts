import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { processRufflyJobs } from "@/lib/ruffly/jobs/processor";
import { isRufflyEnabled } from "@/lib/ruffly/flags";
import { isValidActivationCutoff } from "@/lib/scheduler/eligibility";
import { isCustomerJobsEnabled } from "@/lib/scheduler/flags";
import { readCustomerJobsCutoff } from "@/lib/scheduler/locks";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!isRufflyEnabled()) return NextResponse.json({ ok: true, skipped: true, reason: "RUFFLY_ENABLED=false" });
  // Separate from the scheduler master switch. Default off. A missing activation
  // cutoff also refuses, so historical ruffly_job_queue rows are not claimed.
  if (!isCustomerJobsEnabled(process.env.SCHEDULER_CUSTOMER_JOBS_ENABLED)) {
    return NextResponse.json({ ok: true, skipped: true, reason: "customer_jobs_disabled" });
  }
  const cutoff = await readCustomerJobsCutoff();
  if (!isValidActivationCutoff(cutoff)) {
    return NextResponse.json({ ok: true, skipped: true, reason: "activation_cutoff_unset" });
  }

  try {
    const results = await processRufflyJobs(25);
    return NextResponse.json({ ok: true, processed: results.length, results });
  } catch {
    return NextResponse.json({ ok: false, error: "Job worker failed." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return GET(request);
}
