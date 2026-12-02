import { NextResponse } from "next/server";
import { jobsDueAt, slotKey } from "@/lib/cloudflare-schedule";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { claimScheduledJobLock, finishScheduledJobLock, scheduledJobMayRun } from "@/lib/scheduled-job-lock";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_JOBS_PER_TICK = 8;

async function dispatchJob(request: Request, path: string, authorization: string) {
  const url = new URL(path, request.url);
  const init = { method: "GET", headers: { authorization } };
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = getCloudflareContext() as {
      env?: { WORKER_SELF_REFERENCE?: { fetch: (input: Request) => Promise<Response> } };
    };
    if (env?.WORKER_SELF_REFERENCE) {
      return await env.WORKER_SELF_REFERENCE.fetch(new Request(url, init));
    }
  } catch {
    // Next.js dev and `next build` have no Worker service binding.
  }
  return fetch(new Request(url, init));
}

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const authorization = request.headers.get("authorization")?.trim();
  if (!authorization) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const now = new Date();
  const slot = slotKey(now);
  const due = jobsDueAt(now).slice(0, MAX_JOBS_PER_TICK);
  const results: Array<{ id: string; ok: boolean; status?: number; skipped?: string; error?: string }> = [];

  for (const job of due) {
    const lock = await claimScheduledJobLock(job.id, slot, now.getTime());
    // A missing table, a failed read, or a live lock all return claimed false.
    // The tick does not run unless the lock row was persisted.
    if (!scheduledJobMayRun(lock)) {
      results.push({ id: job.id, ok: true, skipped: "not-claimed" });
      continue;
    }
    try {
      const response = await dispatchJob(request, job.path, authorization);
      const ok = response.ok;
      results.push({ id: job.id, ok, status: response.status });
      await response.body?.cancel().catch(() => undefined);
      await finishScheduledJobLock(job.id, slot, ok ? "completed" : "failed", `HTTP ${response.status}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Job dispatch failed.";
      results.push({ id: job.id, ok: false, error: message });
      await finishScheduledJobLock(job.id, slot, "failed", message);
    }
  }

  console.info(
    JSON.stringify({
      event: "cron_dispatch",
      slot,
      ran: results.map((result) => ({ id: result.id, ok: result.ok, status: result.status ?? null, skipped: result.skipped ?? null }))
    })
  );

  return NextResponse.json({ ok: true, slot, results });
}
