import { pacificTodayKey } from "@/lib/user-interactions/pacific";
import type { ExecutiveBriefingSlot } from "@/lib/executive-assistant/types";

const ZONE = "America/Los_Angeles";

export type PacificWallClock = {
  dateKey: string;
  hour: number;
  minute: number;
};

export function pacificWallClock(now = new Date()): PacificWallClock {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    hour: "numeric",
    minute: "numeric",
    hour12: false
  });
  const parts = formatter.formatToParts(now);
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === "hour") hour = Number(part.value);
    if (part.type === "minute") minute = Number(part.value);
  }
  if (hour === 24) hour = 0;
  return { dateKey: pacificTodayKey(now), hour, minute };
}

/** Briefing fire times in Pacific local time (DST-safe via Intl). */
export const BRIEFING_SLOT_SCHEDULE: Record<ExecutiveBriefingSlot, { hour: number; minute: number }> = {
  morning: { hour: 6, minute: 30 },
  midday: { hour: 12, minute: 0 },
  evening: { hour: 20, minute: 0 }
};

export function briefingSlotDue(slot: ExecutiveBriefingSlot, clock: PacificWallClock): boolean {
  const target = BRIEFING_SLOT_SCHEDULE[slot];
  return clock.hour === target.hour && clock.minute === target.minute;
}

/** One logical daily briefing per slot — catch-up uses the same key (retry-safe). */
export function briefingIdempotencyKey(slot: ExecutiveBriefingSlot, dateKey: string, _catchUp = false): string {
  return `briefing:${slot}:${dateKey}`;
}

export function slotsDueNow(now = new Date()): ExecutiveBriefingSlot[] {
  const clock = pacificWallClock(now);
  const slots: ExecutiveBriefingSlot[] = [];
  if (briefingSlotDue("morning", clock)) slots.push("morning");
  if (briefingSlotDue("midday", clock)) slots.push("midday");
  if (briefingSlotDue("evening", clock)) slots.push("evening");
  return slots;
}