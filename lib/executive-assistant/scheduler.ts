import { recordBriefingRun, hasBriefingRun } from "@/lib/executive-assistant/outbox";
import {
  BRIEFING_SLOT_SCHEDULE,
  briefingIdempotencyKey,
  briefingSlotDue,
  pacificWallClock,
  type PacificWallClock
} from "@/lib/executive-assistant/pacific-schedule";
import type { ExecutiveBriefingSlot } from "@/lib/executive-assistant/types";

/** Slots that should have fired today but have no briefing run yet (catch-up, same idempotency key). */
export function missedBriefingSlotsForToday(now = new Date(), clock: PacificWallClock = pacificWallClock(now)): ExecutiveBriefingSlot[] {
  const slots = Object.keys(BRIEFING_SLOT_SCHEDULE) as ExecutiveBriefingSlot[];
  const missed: ExecutiveBriefingSlot[] = [];
  for (const slot of slots) {
    const target = BRIEFING_SLOT_SCHEDULE[slot];
    const pastSlot =
      clock.hour > target.hour || (clock.hour === target.hour && clock.minute > target.minute);
    if (pastSlot) missed.push(slot);
  }
  return missed;
}

export function slotsToProcessNow(now = new Date()): ExecutiveBriefingSlot[] {
  const clock = pacificWallClock(now);
  const dueNow: ExecutiveBriefingSlot[] = [];
  for (const slot of Object.keys(BRIEFING_SLOT_SCHEDULE) as ExecutiveBriefingSlot[]) {
    if (briefingSlotDue(slot, clock)) dueNow.push(slot);
  }
  const missed = missedBriefingSlotsForToday(now, clock);
  const merged = new Set<ExecutiveBriefingSlot>([...dueNow, ...missed]);
  return [...merged];
}

export async function shouldRunBriefingSlot(
  supabase: ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>,
  slot: ExecutiveBriefingSlot,
  clock: PacificWallClock
): Promise<{ run: boolean; catchUp: boolean; idempotencyKey: string }> {
  const idempotencyKey = briefingIdempotencyKey(slot, clock.dateKey, false);
  if (await hasBriefingRun(supabase, idempotencyKey)) {
    return { run: false, catchUp: false, idempotencyKey };
  }
  const dueNow = briefingSlotDue(slot, clock);
  const missed = missedBriefingSlotsForToday(new Date(), clock).includes(slot);
  if (!dueNow && !missed) return { run: false, catchUp: false, idempotencyKey };
  return { run: true, catchUp: !dueNow && missed, idempotencyKey };
}

export { recordBriefingRun };