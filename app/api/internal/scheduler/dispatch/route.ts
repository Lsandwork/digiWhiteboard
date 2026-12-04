import { NextResponse } from "next/server";
import { executionKey, jobsForTick } from "@/lib/scheduler/catalog";
import { isValidActivationCutoff } from "@/lib/scheduler/eligibility";
import { isCustomerJobsEnabled, isSchedulerEnabled } from "@/lib/scheduler/flags";
import { claimSchedulerExecution, finishSchedulerExecution, readCustomerJobsCutoff } from "@/lib/scheduler/locks";
import { schedulerLog } from "@/lib/scheduler/log";
import { SCHEDULER_JOB_TIMEOUT_MS, SCHEDULER_LOCK_DEADLINE_MS } from "@/lib/scheduler/retry";
import { verifySchedulerRequest } from "@/lib/scheduler/signature";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 1024;

type ServiceBinding = {
  fetch: (input: Request) => Promise<Response>;
};

function parseSignedSlot(body: string, timestamp: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const slot = (parsed as { slot?: unknown }).slot;
  if (typeof slot !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot)) return null;
  const timestampMs = Number(timestamp) * 1000;
  const slotMs = Date.parse(`${slot}:00.000Z`);
  if (!Number.isFinite(timestampMs) || !Number.isFinite(slotMs) || Math.abs(slotMs - timestampMs) >= 60_000) {
    return null;
  }
  return slot;
}

async function callJob(
  requestUrl: string, path: string, cronSecret: string, timeoutMs = SCHEDULER_JOB_TIMEOUT_MS, slot?: string
): Promise<Response> {
  const url = new URL(path, requestUrl);
  const init: RequestInit = {
    method: "GET",
    headers: {
      authorization: "Bearer " + cronSecret,
      ...(slot ? { "x-ruffops-scheduled-slot": slot } : {})
    },
    signal: AbortSignal.timeout(timeoutMs)
  };
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const context = getCloudflareContext() as { env?: { WORKER_SELF_REFERENCE?: ServiceBinding } };
    const binding = context.env?.WORKER_SELF_REFERENCE;
    if (binding) return await binding.fetch(new Request(url, init));
  } catch {
    // `next dev` has no Worker service binding.
  }
  return fetch(new Request(url, init));
}

export async function POST(request: Request) {
  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const verdict = await verifySchedulerRequest({
    secret: process.env.SCHEDULER_DISPATCH_SECRET,
    timestamp: request.headers.get("x-scheduler-timestamp"),
    signature: request.headers.get("x-scheduler-signature"),
    body: raw,
    nowMs: Date.now()
  });
  if (verdict !== "ok") {
    schedulerLog("error", "scheduler_dispatch_rejected", { code: verdict });
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const careOnly = isSchedulerEnabled(process.env.TL_CARE_SYNC_ONLY);
  if (!careOnly && !isSchedulerEnabled(process.env.CLOUDFLARE_CRONS_ENABLED)) {
    schedulerLog("info", "scheduler_dispatch_disabled", {});
    return NextResponse.json({ ok: true, disabled: true, results: [] });
  }

  const timestamp = request.headers.get("x-scheduler-timestamp") ?? "";
  const slot = parseSignedSlot(raw, timestamp);
  if (!slot) {
    schedulerLog("error", "scheduler_dispatch_rejected", { code: "bad_slot" });
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (careOnly) {
    const cronSecret = process.env.CRON_SECRET?.trim();
    if (!cronSecret) return NextResponse.json({ ok: false }, { status: 503 });
    // The care route claims its own database lease, also shared with manual sync.
    try {
      const response = await callJob(request.url, "/api/cron/tl-digi-board-sync", cronSecret, 55_000, slot);
      await response.body?.cancel().catch(() => undefined);
      const result = { id: "tl-digi-board-sync", ok: response.ok, status: response.status };
      schedulerLog(response.ok ? "info" : "error", "scheduler_dispatch_tl_care", { slot, ...result });
      return NextResponse.json({ ok: response.ok, results: [result] }, { status: response.ok ? 200 : 503 });
    } catch {
      schedulerLog("error", "scheduler_dispatch_tl_care", { slot, code: "dispatch_failed" });
      return NextResponse.json({ ok: false }, { status: 503 });
    }
  }

  const customerEnabled = isCustomerJobsEnabled(process.env.SCHEDULER_CUSTOMER_JOBS_ENABLED);
  const cutoff = customerEnabled ? await readCustomerJobsCutoff() : null;
  const jobs = jobsForTick({
    now: new Date(`${slot}:00.000Z`),
    schedulerEnabled: true,
    customerJobsEnabled: customerEnabled,
    customerCutoff: isValidActivationCutoff(cutoff) ? cutoff : null
  });
  const cronSecret = process.env.CRON_SECRET?.trim() ?? "";
  const results: Array<{ id: string; ok: boolean; status?: number; skipped?: string; code?: string }> = [];

  for (const job of jobs) {
    const key = executionKey(job.id, slot);
    const claimed = await claimSchedulerExecution({
      idempotencyKey: key,
      jobId: job.id,
      slotKey: slot,
      deadlineAt: new Date(Date.now() + SCHEDULER_LOCK_DEADLINE_MS).toISOString()
    });
    if (!claimed) {
      schedulerLog("info", "scheduler_lock_not_claimed", { job: job.id });
      results.push({ id: job.id, ok: true, skipped: "lock" });
      continue;
    }
    if (!cronSecret) {
      await finishSchedulerExecution(key, "failed", "cron_secret_missing");
      results.push({ id: job.id, ok: false, code: "cron_secret_missing" });
      continue;
    }
    try {
      const response = await callJob(request.url, job.path, cronSecret);
      const ok = response.ok;
      await response.body?.cancel().catch(() => undefined);
      await finishSchedulerExecution(key, ok ? "completed" : "failed", ok ? "" : `http_${response.status}`);
      results.push({ id: job.id, ok, status: response.status });
    } catch (error) {
      const code =
        error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
          ? "timeout"
          : "dispatch_failed";
      await finishSchedulerExecution(key, "failed", code);
      results.push({ id: job.id, ok: false, code });
    }
  }

  const failed = results.filter((row) => row.ok === false).length;
  if (failed > 0) {
    schedulerLog("error", "scheduler_dispatch_jobs_failed", { slot, failed, jobs: results.length });
  } else {
    schedulerLog("info", "scheduler_dispatch", { slot, jobs: results.length });
  }
  return NextResponse.json({ ok: true, disabled: false, slot, results });
}
