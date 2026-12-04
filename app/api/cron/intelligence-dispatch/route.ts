import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { dispatchScheduledIntelligence } from "@/lib/intelligence/orchestrator";
import { pacificBusinessDate } from "@/lib/intelligence/config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Consolidated RuffOps Intelligence dispatcher.
 * One cron route selects the investigation slot from Pacific local time
 * instead of creating a separate trigger per agent.
 */
function selectSlot(now = new Date()): "health" | "operations" | "external" | "briefing" {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
    weekday: "short"
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");

  // Opening briefing window ~ before club open (06:00–06:29 Pacific).
  if (hour === 6 && minute < 30) return "briefing";
  // Midday review.
  if (hour === 12 && minute < 30) return "briefing";
  // End-of-day summary.
  if (hour === 18 && minute < 30) return "briefing";
  // Health roughly every other 15-min tick.
  if (minute < 15) return "health";
  if (minute < 30) return "operations";
  if (minute < 45) return "external";
  return "operations";
}

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const slot = selectSlot();
    const result = await dispatchScheduledIntelligence({ slot });
    return NextResponse.json({
      ok: true,
      slot,
      businessDate: pacificBusinessDate(),
      correlationId: result.correlationId,
      enqueued: result.enqueued.map((row) => ({
        agentId: row.run.agentId,
        runId: row.run.id,
        created: row.created,
        schemaReady: row.schemaReady
      })),
      processed: result.processed,
      provider: result.provider
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Intelligence dispatch failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
