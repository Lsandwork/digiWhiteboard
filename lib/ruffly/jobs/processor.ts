import { processStoredGingrWebhook } from "@/lib/integrations/gingr/webhooks/process";
import { getSmsProvider } from "@/lib/integrations/sms/provider";
import { writeRufflyAuditLog } from "@/lib/ruffly/audit";
import { canSendToContact } from "@/lib/ruffly/consent/gate";
import { isRufflySmsSendingEnabled } from "@/lib/ruffly/flags";
import { guardJobFromRow, openingDisposition, quietHoursDeferPatch, staleRunningLeasePatch } from "@/lib/ruffly/jobs/guards";
import { runReviewRequestFromCheckout } from "@/lib/ruffly/jobs/review-request";
import { claimDueRufflyJobs, recoverStaleRunningRufflyJobs } from "@/lib/ruffly/queue/jobs";
import { getServiceSupabase } from "@/lib/supabase/server";

async function completeJob(id: string, patch: Record<string, unknown> = {}) {
  const supabase = getServiceSupabase();
  await supabase
    .from("ruffly_job_queue")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...patch
    })
    .eq("id", id);
}

async function failJob(id: string, error: string) {
  const supabase = getServiceSupabase();
  await supabase
    .from("ruffly_job_queue")
    .update({
      status: "failed",
      last_error: error,
      updated_at: new Date().toISOString(),
      run_after: new Date(Date.now() + 5 * 60_000).toISOString()
    })
    .eq("id", id);
}

async function cancelJob(id: string) {
  const supabase = getServiceSupabase();
  await supabase.from("ruffly_job_queue").update(staleRunningLeasePatch("cancel")).eq("id", id).eq("status", "running");
}

async function deferJobUntilSendWindow(id: string, runAfter: string) {
  const supabase = getServiceSupabase();
  await supabase.from("ruffly_job_queue").update(quietHoursDeferPatch(runAfter)).eq("id", id).eq("status", "running");
}

export async function processRufflyJobs(limit = 20) {
  const now = new Date();
  await recoverStaleRunningRufflyJobs(now);
  const jobs = await claimDueRufflyJobs(limit);
  const results = [];
  for (const job of jobs) {
    try {
      const disposition = openingDisposition(guardJobFromRow(job), now);
      if (disposition.kind === "cancel") {
        await cancelJob(job.id);
        results.push({ id: job.id, ok: true, skipped: "max_age_exceeded" });
        continue;
      }
      if (disposition.kind === "defer") {
        await deferJobUntilSendWindow(job.id, disposition.runAfter);
        results.push({ id: job.id, ok: true, skipped: "quiet_hours" });
        continue;
      }

      if (job.job_type === "gingr_webhook_process") {
        // Stored webhook payload only. Contact-change jobs are not reconciled against live Gingr and do not send.
        const eventId = String(job.payload?.eventId || "");
        await processStoredGingrWebhook(eventId);
        await completeJob(job.id);
        results.push({ id: job.id, ok: true });
        continue;
      }

      if (job.job_type === "review_request_from_checkout") {
        const supabase = getServiceSupabase();
        const sms = getSmsProvider();
        const outcome = await runReviewRequestFromCheckout({
          job: {
            id: job.id,
            created_at: job.created_at,
            idempotency_key: job.idempotency_key,
            payload: job.payload && typeof job.payload === "object" ? job.payload : {}
          },
          now,
          loadContact: async (ownerId) => {
            const { data: contact } = await supabase
              .from("ruffly_contacts")
              .select("id, phone, phone_normalized")
              .eq("gingr_owner_id", ownerId)
              .maybeSingle();
            return contact;
          },
          canSend: async (contactId) =>
            canSendToContact({
              contactId,
              channel: "sms",
              purpose: "transactional"
            }),
          insertReviewRequest: async (row) => {
            const inserted = await supabase.from("ruffly_review_requests").insert(row).select("id").maybeSingle();
            if (!inserted.error && inserted.data?.id) return { ok: true };
            if (inserted.error?.code === "23505") return { ok: false, duplicate: true };
            return { ok: false, duplicate: false, error: inserted.error?.message || "review request insert failed" };
          },
          sendSms: async (attempt) => {
            const sent = await sms.send({
              to: attempt.to,
              purpose: "transactional",
              body: attempt.body,
              idempotencyKey: attempt.idempotencyKey,
              costMetadata: { category: "CLIENT_RUFFLY_REVIEW", templateKey: "ruffly_review_request" }
            });
            if (!sent.ok) throw new Error(sent.error || "SMS send failed");
          },
          smsSendingEnabled: isRufflySmsSendingEnabled(),
          smsConfigured: sms.isConfigured()
        });
        if (outcome.action === "cancelled") {
          await cancelJob(job.id);
          results.push({ id: job.id, ok: true, skipped: "max_age_exceeded" });
          continue;
        }
        if (outcome.action === "deferred") {
          await deferJobUntilSendWindow(job.id, outcome.runAfter);
          results.push({ id: job.id, ok: true, skipped: "quiet_hours" });
          continue;
        }
        if (outcome.action === "duplicate") {
          await completeJob(job.id);
          results.push({ id: job.id, ok: true, skipped: "review_request_exists" });
          continue;
        }
        if (outcome.action === "skipped") {
          await completeJob(job.id);
          results.push({ id: job.id, ok: true, skipped: outcome.reason });
          continue;
        }
        await completeJob(job.id);
        results.push({ id: job.id, ok: true });
        continue;
      }

      if (job.job_type === "send_sms") {
        const contactId = String(job.payload?.contactId || "");
        const gate = await canSendToContact({
          contactId,
          channel: "sms",
          purpose: (job.payload?.purpose as "transactional" | "marketing") || "transactional"
        });
        if (!gate.allowed) {
          await completeJob(job.id);
          results.push({ id: job.id, ok: true, skipped: gate.reason });
          continue;
        }
        if (!isRufflySmsSendingEnabled()) {
          await completeJob(job.id);
          results.push({ id: job.id, ok: true, skipped: "sending_disabled" });
          continue;
        }
        const sms = getSmsProvider();
        const jobIdempotency = job.idempotency_key ? String(job.idempotency_key) : `ruffly-job:${job.id}`;
        const sent = await sms.send({
          to: String(job.payload?.to || ""),
          body: String(job.payload?.body || ""),
          purpose: (job.payload?.purpose as "transactional" | "marketing") || "transactional",
          idempotencyKey: jobIdempotency.slice(0, 64),
          costMetadata: { category: "CLIENT_TRANSACTIONAL", templateKey: "ruffly_job_send_sms" }
        });
        if (!sent.ok) throw new Error(sent.error || "SMS send failed");
        await completeJob(job.id);
        results.push({ id: job.id, ok: true });
        continue;
      }

      if (job.job_type === "low_feedback_alert") {
        const supabase = getServiceSupabase();
        const feedbackId = String(job.payload?.feedbackId || "");
        if (feedbackId) {
          await supabase
            .from("ruffly_feedback")
            .update({ status: "needs_follow_up", urgency: "critical", updated_at: new Date().toISOString() })
            .eq("id", feedbackId);
        }
        await writeRufflyAuditLog({
          action: "ruffly.feedback.low_alert",
          entityType: "ruffly_feedback",
          entityId: feedbackId || undefined,
          details: {
            contactId: job.payload?.contactId ?? null,
            rating: job.payload?.rating ?? null
          }
        });
        await completeJob(job.id);
        results.push({ id: job.id, ok: true });
        continue;
      }

      await completeJob(job.id);
      results.push({ id: job.id, ok: true, skipped: "unsupported_or_noop" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Job failed";
      await failJob(job.id, message);
      results.push({ id: job.id, ok: false, error: message });
    }
  }
  return results;
}
