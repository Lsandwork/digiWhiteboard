import { cleanWarning } from "@/lib/ops-command-center/live-floor";

/** Read-only feeding profile from Gingr reservation / animal payloads (no completion status). */
export type GingrReservationFeedingProfile = {
  /** Primary textarea — e.g. "2 CUP AM/PM" (UI: Feeding Instructions). */
  feedingInstructions: string | null;
  /** Dropdown label — e.g. "Owner Food" (API: feeding_type). */
  feedingType: string | null;
  /** Schedule label — e.g. "Twice Daily" (API: feeding_schedule or feeding_time). */
  feedingSchedule: string | null;
  /** Numeric count — e.g. 2 (API: number_of_feedings). */
  numberOfFeedings: number | null;
  breakfast: boolean | null;
  lunch: boolean | null;
  dinner: boolean | null;
  foodType: string | null;
  amountOfFood: string | null;
  feedingUnit: string | null;
  specialFeedingInstructions: string | null;
  supplements: boolean | null;
  supplementInstructions: string | null;
  /** Legacy webhook flat fields (Gingr event entity_data). */
  feedingMethod: string | null;
  feedingNotes: string | null;
  feedingTime: string | null;
  feedingAmount: string | null;
  /** Which API keys were populated (admin diagnostics). */
  sourceKeys: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "object") return cleanWarning(value);
  const out = String(value).trim();
  return out ? out : null;
}

function boolish(value: unknown): boolean | null {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return value;
  const s = String(value).toLowerCase().trim();
  if (["1", "true", "yes", "y", "on"].includes(s)) return true;
  if (["0", "false", "no", "n", "off"].includes(s)) return false;
  return null;
}

function intish(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

function firstText(record: Record<string, unknown>, keys: string[]): { value: string | null; key: string | null } {
  for (const key of keys) {
    const cleaned = cleanWarning(record[key]) ?? text(record[key]);
    if (cleaned) return { value: cleaned, key };
  }
  return { value: null, key: null };
}

/** Gingr Partner API + webhook field names mapped to Fitdog boarding check-in UI. */
export const GINGR_FEEDING_FIELD_ALIASES = {
  feedingInstructions: [
    "feeding_instructions",
    "feeding_instruction",
    "feeding_notes",
    "special_feeding_instructions",
    "r_feeding_instructions"
  ],
  feedingType: ["feeding_type", "feeding_method"],
  feedingSchedule: ["feeding_schedule", "feeding_time", "schedule"],
  numberOfFeedings: ["number_of_feedings", "num_feedings", "feeding_count"],
  breakfast: ["breakfast", "feeding_breakfast", "am_feeding"],
  lunch: ["lunch", "feeding_lunch", "midday_feeding"],
  dinner: ["dinner", "feeding_dinner", "pm_feeding"],
  foodType: ["food_type", "feeding_food_type"],
  amountOfFood: ["amount_of_food", "feeding_amount", "food_amount"],
  feedingUnit: ["feeding_unit", "unit", "food_unit"],
  specialFeedingInstructions: ["special_feeding_instructions", "feeding_special_instructions"],
  supplements: ["supplements", "has_supplements", "supplement"],
  supplementInstructions: ["supplement_instructions", "supplement_notes", "supplements_instructions"]
} as const;

function collectNested(record: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...record };
  for (const nestKey of ["warnings", "notes", "feeding", "reservation_feeding", "care", "entity_data"]) {
    const nested = asRecord(record[nestKey]);
    if (!nested) continue;
    for (const [k, v] of Object.entries(nested)) {
      if (merged[k] == null && v != null) merged[k] = v;
    }
  }
  return merged;
}

export function parseGingrReservationFeedingProfile(payload: unknown): GingrReservationFeedingProfile | null {
  const record = asRecord(payload);
  if (!record) return null;
  const r = collectNested(record);
  const sourceKeys: string[] = [];

  const track = (key: string | null) => {
    if (key && !sourceKeys.includes(key)) sourceKeys.push(key);
  };

  const instr = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.feedingInstructions]);
  track(instr.key);

  const type = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.feedingType]);
  track(type.key);

  const schedule = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.feedingSchedule]);
  track(schedule.key);

  let numberOfFeedings: number | null = null;
  for (const key of GINGR_FEEDING_FIELD_ALIASES.numberOfFeedings) {
    const n = intish(r[key]);
    if (n != null) {
      numberOfFeedings = n;
      track(key);
      break;
    }
  }

  const breakfast = (() => {
    for (const key of GINGR_FEEDING_FIELD_ALIASES.breakfast) {
      const b = boolish(r[key]);
      if (b != null) {
        track(key);
        return b;
      }
    }
    return null;
  })();
  const lunch = (() => {
    for (const key of GINGR_FEEDING_FIELD_ALIASES.lunch) {
      const b = boolish(r[key]);
      if (b != null) {
        track(key);
        return b;
      }
    }
    return null;
  })();
  const dinner = (() => {
    for (const key of GINGR_FEEDING_FIELD_ALIASES.dinner) {
      const b = boolish(r[key]);
      if (b != null) {
        track(key);
        return b;
      }
    }
    return null;
  })();

  const foodType = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.foodType]);
  track(foodType.key);
  const amount = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.amountOfFood]);
  track(amount.key);
  const unit = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.feedingUnit]);
  track(unit.key);

  const special = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.specialFeedingInstructions]);
  track(special.key);

  let supplements: boolean | null = null;
  for (const key of GINGR_FEEDING_FIELD_ALIASES.supplements) {
    const b = boolish(r[key]);
    if (b != null) {
      supplements = b;
      track(key);
      break;
    }
  }

  const supplementInstr = firstText(r, [...GINGR_FEEDING_FIELD_ALIASES.supplementInstructions]);
  track(supplementInstr.key);

  const feedingNotes = cleanWarning(r.feeding_notes) ?? text(r.feeding_notes);
  if (feedingNotes && !sourceKeys.includes("feeding_notes")) sourceKeys.push("feeding_notes");

  const profile: GingrReservationFeedingProfile = {
    feedingInstructions: instr.value ?? feedingNotes ?? special.value,
    feedingType: type.value,
    feedingSchedule: schedule.value,
    numberOfFeedings,
    breakfast,
    lunch,
    dinner,
    foodType: foodType.value,
    amountOfFood: amount.value,
    feedingUnit: unit.value,
    specialFeedingInstructions: special.value,
    supplements,
    supplementInstructions: supplementInstr.value,
    feedingMethod: cleanWarning(r.feeding_method) ?? text(r.feeding_method),
    feedingNotes,
    feedingTime: text(r.feeding_time),
    feedingAmount: text(r.feeding_amount),
    sourceKeys
  };

  const hasData =
    profile.feedingInstructions ||
    profile.feedingType ||
    profile.feedingSchedule ||
    profile.numberOfFeedings != null ||
    profile.breakfast != null ||
    profile.lunch != null ||
    profile.dinner != null ||
    profile.foodType ||
    profile.amountOfFood ||
    profile.feedingUnit ||
    profile.supplements != null ||
    profile.supplementInstructions;

  return hasData ? profile : null;
}

function feedingScheduleLooksLikePeriodTokens(schedule: string): boolean {
  const tokens = schedule
    .split(/[,·|/]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((t) => /^(am|pm|noon|lunch|mid-?day|night|morning|evening|dinner|breakfast)$/.test(t));
}

export function formatFeedingScheduleLabel(profile: GingrReservationFeedingProfile): string {
  const meals: string[] = [];
  if (profile.breakfast) meals.push("Breakfast");
  if (profile.lunch) meals.push("Lunch");
  if (profile.dinner) meals.push("Dinner");
  if (meals.length) return meals.join(" · ");
  if (profile.feedingSchedule && !feedingScheduleLooksLikePeriodTokens(profile.feedingSchedule)) {
    return profile.feedingSchedule;
  }
  if (profile.feedingTime) return profile.feedingTime.replace(/,/g, " · ");
  if (profile.feedingSchedule) return profile.feedingSchedule.replace(/,/g, " · ");
  if (profile.numberOfFeedings != null) {
    return profile.numberOfFeedings === 1 ? "Once daily" : `${profile.numberOfFeedings} feedings`;
  }
  return "On file";
}

export function formatFeedingDetailLine(profile: GingrReservationFeedingProfile): string {
  const parts: string[] = [];
  if (profile.feedingInstructions) parts.push(profile.feedingInstructions);
  if (profile.foodType) parts.push(`Food: ${profile.foodType}`);
  if (profile.amountOfFood || profile.feedingUnit) {
    const amt = [profile.amountOfFood, profile.feedingUnit].filter(Boolean).join(" ");
    if (amt) parts.push(amt);
  }
  if (profile.feedingType) parts.push(profile.feedingType);
  if (profile.feedingAmount && !profile.feedingInstructions?.includes(profile.feedingAmount)) {
    parts.push(`Amounts: ${profile.feedingAmount}`);
  }
  if (profile.supplements) {
    parts.push(profile.supplementInstructions ? `Supplements: ${profile.supplementInstructions}` : "Supplements: yes");
  }
  return parts.join(" · ").slice(0, 320);
}

export function mergeFeedingProfiles(
  primary: GingrReservationFeedingProfile | null | undefined,
  secondary: GingrReservationFeedingProfile | null | undefined
): GingrReservationFeedingProfile | null {
  if (!primary) return secondary ?? null;
  if (!secondary) return primary;
  const keys = [...new Set([...primary.sourceKeys, ...secondary.sourceKeys])];
  return {
    feedingInstructions: primary.feedingInstructions ?? secondary.feedingInstructions,
    feedingType: primary.feedingType ?? secondary.feedingType,
    feedingSchedule: primary.feedingSchedule ?? secondary.feedingSchedule,
    numberOfFeedings: primary.numberOfFeedings ?? secondary.numberOfFeedings,
    breakfast: primary.breakfast ?? secondary.breakfast,
    lunch: primary.lunch ?? secondary.lunch,
    dinner: primary.dinner ?? secondary.dinner,
    foodType: primary.foodType ?? secondary.foodType,
    amountOfFood: primary.amountOfFood ?? secondary.amountOfFood,
    feedingUnit: primary.feedingUnit ?? secondary.feedingUnit,
    specialFeedingInstructions: primary.specialFeedingInstructions ?? secondary.specialFeedingInstructions,
    supplements: primary.supplements ?? secondary.supplements,
    supplementInstructions: primary.supplementInstructions ?? secondary.supplementInstructions,
    feedingMethod: primary.feedingMethod ?? secondary.feedingMethod,
    feedingNotes: primary.feedingNotes ?? secondary.feedingNotes,
    feedingTime: primary.feedingTime ?? secondary.feedingTime,
    feedingAmount: primary.feedingAmount ?? secondary.feedingAmount,
    sourceKeys: keys
  };
}

/** Parse GET /api/v1/get_feeding_info response into the same profile shape. */
export function parseGingrFeedingInfoPayload(payload: unknown): GingrReservationFeedingProfile | null {
  const data = asRecord(payload)?.data ?? payload;
  if (Array.isArray(data)) {
    for (const item of data) {
      const parsed = parseGingrReservationFeedingProfile(item);
      if (parsed) return parsed;
    }
    return null;
  }
  return parseGingrReservationFeedingProfile(data ?? payload);
}