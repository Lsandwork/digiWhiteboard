import { getAnimalPhotosFromCachedBackOfHouse } from "@/lib/board-animal-photo-sources";
import {
  fetchGingrCustomAnimalIcons,
  type CheckedInGingrDog,
  type FighterRotationIcon
} from "@/lib/gingr-custom-animal-icons";
import { getCachedGingrAnimalPhotoUrl } from "@/lib/gingr-animal-photo";
import {
  collectHandlingInstructions,
  FIGHTER_ROTATION_DURATION_MINUTES,
  FIGHTER_ROTATION_DURATION_MS,
  FIGHTER_ROTATION_NOTICE_SOURCE,
  FIGHTER_ROTATION_NOTICE_TITLE,
  safeFighterPhotoUrl,
  serializeFighterRotationNotice,
  type FighterRotationDogNotice
} from "@/lib/staff/fighter-rotation-notice";
import { upsertFighterRotationNoticeState, type StaffPushNoticeInput } from "@/lib/staff/push-notices";
import { saveStaffHandlingProfile } from "@/lib/staff/staff-handling-profiles";
import type { LiveDog } from "@/lib/types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export {
  FIGHTER_ROTATION_DURATION_MS,
  FIGHTER_ROTATION_NOTICE_SOURCE,
  FIGHTER_ROTATION_NOTICE_TITLE
};

export type FighterRotationConflict = {
  arrivingAnimalId: string;
  arrivingDogName: string;
  relatedDogs: Array<{ animalId: string; dogName: string }>;
  comments: string[];
  sourceComment: string;
};

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripHtml(value: string) {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `comment` mentions `dogName` as a whole token (supports multi-word names). */
export function commentMentionsDogName(comment: string, dogName: string) {
  const haystack = stripHtml(comment);
  const name = String(dogName ?? "").trim();
  if (!haystack || name.length < 2) return false;
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\b`, "i");
  return pattern.test(haystack);
}

export function findDogsMentionedInComment(
  comment: string,
  candidates: Array<{ animalId: string; dogName: string }>,
  options?: { excludeAnimalId?: string | null }
) {
  const exclude = options?.excludeAnimalId ? String(options.excludeAnimalId) : null;
  const sorted = [...candidates]
    .filter((dog) => dog.animalId && dog.dogName && dog.animalId !== exclude)
    .sort((a, b) => b.dogName.length - a.dogName.length);

  const matches: Array<{ animalId: string; dogName: string }> = [];
  const seen = new Set<string>();
  for (const dog of sorted) {
    if (!commentMentionsDogName(comment, dog.dogName)) continue;
    if (seen.has(dog.animalId)) continue;
    seen.add(dog.animalId);
    matches.push({ animalId: dog.animalId, dogName: dog.dogName });
  }
  return matches;
}

export function buildFighterRotationDogNotice(input: {
  animalId: string;
  dogName: string;
  photoUrl?: string | null;
  fighter: boolean;
  rotation: boolean;
  fighterIconClass?: string | null;
  fighterIconTitle?: string | null;
  rotationIconClass?: string | null;
  rotationIconTitle?: string | null;
  comments: FighterRotationDogNotice["comments"];
  nowMs?: number;
}): FighterRotationDogNotice {
  const nowMs = input.nowMs ?? Date.now();
  return {
    animalId: input.animalId,
    dogName: input.dogName,
    photoUrl: safeFighterPhotoUrl(input.photoUrl),
    fighter: input.fighter,
    rotation: input.rotation,
    fighterIconClass: input.fighter ? input.fighterIconClass ?? null : null,
    fighterIconTitle: input.fighter ? input.fighterIconTitle ?? null : null,
    rotationIconClass: input.rotation ? input.rotationIconClass ?? null : null,
    rotationIconTitle: input.rotation ? input.rotationIconTitle ?? null : null,
    comments: input.comments,
    startedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + FIGHTER_ROTATION_DURATION_MS).toISOString()
  };
}

export function buildFighterRotationNoticeInput(conflict: FighterRotationConflict, nowMs = Date.now()): StaffPushNoticeInput {
  const dog = buildFighterRotationDogNotice({
    animalId: conflict.arrivingAnimalId,
    dogName: conflict.arrivingDogName,
    fighter: true,
    rotation: true,
    comments: conflict.comments.filter(Boolean).map((text) => ({ kind: "combined" as const, text })),
    nowMs
  });
  return {
    title: FIGHTER_ROTATION_NOTICE_TITLE,
    message: serializeFighterRotationNotice([dog]),
    priority: "urgent",
    display_mode: "urgent",
    display_duration_minutes: FIGHTER_ROTATION_DURATION_MINUTES,
    expires_at: dog.expiresAt,
    is_default: false,
    source: FIGHTER_ROTATION_NOTICE_SOURCE,
    source_id: conflict.arrivingAnimalId.slice(0, 80)
  };
}

function knownProfilePhoto(animalId: string, photoUrl: string | null | undefined) {
  const direct = safeFighterPhotoUrl(photoUrl);
  if (direct) return direct;
  const cached = getCachedGingrAnimalPhotoUrl(animalId);
  if (typeof cached === "string") {
    const safeCached = safeFighterPhotoUrl(cached);
    if (safeCached) return safeCached;
  }
  const fromBoard = getAnimalPhotosFromCachedBackOfHouse([animalId]).get(animalId);
  return safeFighterPhotoUrl(fromBoard);
}

export function evaluateFighterRotationConflicts(input: {
  arrivingAnimalId: string;
  arrivingDogName: string;
  arrivingIcon: FighterRotationIcon | null;
  checkedInDogs: CheckedInGingrDog[];
  otherIcons: Map<string, FighterRotationIcon | null>;
}): FighterRotationConflict | null {
  const arrivingId = String(input.arrivingAnimalId ?? "").trim();
  const arrivingName = String(input.arrivingDogName ?? "").trim();
  if (!arrivingId || !arrivingName) return null;

  const others = input.checkedInDogs.filter((dog) => dog.animalId !== arrivingId);
  if (!others.length) return null;

  const related = new Map<string, { animalId: string; dogName: string }>();
  const comments: string[] = [];

  // Arriving dog has Fighter/Rotations notes and others are already in — surface Gingr comments.
  if (input.arrivingIcon?.comment) {
    const mentioned = findDogsMentionedInComment(input.arrivingIcon.comment, others, {
      excludeAnimalId: arrivingId
    });
    for (const dog of mentioned) related.set(dog.animalId, dog);
    comments.push(`${arrivingName}: ${input.arrivingIcon.comment}`);
  }

  // Other checked-in dogs whose Fighter/Rotations notes name the arriving dog.
  for (const other of others) {
    const icon = input.otherIcons.get(other.animalId) ?? null;
    if (!icon?.comment) continue;
    if (!commentMentionsDogName(icon.comment, arrivingName)) continue;
    related.set(other.animalId, { animalId: other.animalId, dogName: other.dogName });
    comments.push(`${other.dogName}: ${icon.comment}`);
  }

  if (!comments.length) return null;

  return {
    arrivingAnimalId: arrivingId,
    arrivingDogName: arrivingName,
    relatedDogs: [...related.values()].sort((a, b) => a.dogName.localeCompare(b.dogName)),
    comments,
    sourceComment: comments[0] ?? input.arrivingIcon?.comment ?? ""
  };
}

/**
 * A check-in of a dog that already has a board row often reuses that row
 * without writing a new display window. The icon alert still has to run.
 * Duplicate webhook retries stay suppressed by the caller.
 */
export function shouldEvaluateFighterOnCheckIn(boardWebhookType: string, duplicateEvent: boolean) {
  return boardWebhookType === "checking_in" && !duplicateEvent;
}

export async function evaluateFighterRotationAlertForCheckIn(
  supabase: SupabaseClient,
  dog: Pick<LiveDog, "gingr_animal_id" | "animal_name" | "id"> & { photo_url?: string | null },
  options?: { skipNotifications?: boolean; actor?: string | null }
) {
  const arrivingAnimalId = dog.gingr_animal_id ? String(dog.gingr_animal_id) : "";
  const arrivingDogName = String(dog.animal_name ?? "").trim();
  if (!arrivingAnimalId || !arrivingDogName) {
    return { alerted: false as const, reason: "missing_animal" as const };
  }

  let icons;
  try {
    icons = await fetchGingrCustomAnimalIcons(arrivingAnimalId);
  } catch (error) {
    console.error("fighter-rotation: arriving icon fetch failed", error);
    return { alerted: false as const, reason: "icon_fetch_failed" as const };
  }

  const instructions = collectHandlingInstructions(icons, arrivingAnimalId);
  if (!instructions) {
    return { alerted: false as const, reason: "no_fighter_rotation_icon" as const, iconCount: icons.length };
  }

  await saveStaffHandlingProfile(supabase, {
    animalId: arrivingAnimalId,
    fighter: instructions.fighter,
    rotation: instructions.rotation,
    comments: instructions.comments,
    fighterIconClass: instructions.fighterIconClass,
    fighterIconTitle: instructions.fighterIconTitle,
    rotationIconClass: instructions.rotationIconClass,
    rotationIconTitle: instructions.rotationIconTitle
  }).catch(() => undefined);

  const incoming = buildFighterRotationDogNotice({
    animalId: arrivingAnimalId,
    dogName: arrivingDogName,
    photoUrl: knownProfilePhoto(arrivingAnimalId, dog.photo_url),
    fighter: instructions.fighter,
    rotation: instructions.rotation,
    fighterIconClass: instructions.fighterIconClass,
    fighterIconTitle: instructions.fighterIconTitle,
    rotationIconClass: instructions.rotationIconClass,
    rotationIconTitle: instructions.rotationIconTitle,
    comments: instructions.comments
  });

  const result = await upsertFighterRotationNoticeState(supabase, incoming, options?.actor ?? "gingr_checkin", {
    skipNotifications: options?.skipNotifications === true
  });
  if (result.outcome === "duplicate" || result.outcome === "refreshed") {
    return { alerted: false as const, reason: "already_active" as const, notice: result.notice };
  }

  if (result.outcome === "queued" && options?.skipNotifications !== true) {
    const { sendFighterRotationEmail } = await import("@/lib/staff/fighter-rotation-email");
    const { buildFighterRotationEmail } = await import("@/lib/staff/fighter-rotation-email");
    void sendFighterRotationEmail(
      buildFighterRotationEmail({
        arrivingDogName,
        relatedDogNames: [],
        comments: instructions.comments.map((comment) => comment.text)
      })
    );
  }

  return {
    alerted: true as const,
    notice: result.notice,
    icons: icons.map((icon) => ({
      id: icon.id,
      title: icon.title,
      className: icon.className,
      checkinAlert: icon.checkinAlert,
      hasComment: Boolean((icon.comment ?? "").trim()),
      commentLength: String(icon.comment ?? "").trim().length
    }))
  };
}
