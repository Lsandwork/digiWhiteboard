import { loadAdminSettingsJsonKey, saveAdminSettingsJsonKey } from "@/lib/admin/settings-json-store";
import { gingrIconFontClass, gingrIconTitle } from "@/lib/staff/gingr-animal-icon";
import type { FighterRotationComment } from "@/lib/staff/fighter-rotation-notice";
import { canRevealFighterRotationNotice } from "@/lib/staff/fighter-rotation-privacy";
import type { LiveBoardResponse } from "@/lib/types";
import { getServiceSupabase } from "@/lib/supabase/server";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export const STAFF_HANDLING_PROFILES_KEY = "staff_handling_profiles";
const PROFILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Background roster backfill for dogs checked in before profile writes existed. */
const ROSTER_RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
let rosterReconcileInFlight: Promise<RosterReconcileResult> | null = null;
let rosterReconcileLastAt = 0;

export type StaffHandlingProfile = {
  animalId: string;
  fighter: boolean;
  rotation: boolean;
  comments: FighterRotationComment[];
  fighterIconClass?: string | null;
  fighterIconTitle?: string | null;
  rotationIconClass?: string | null;
  rotationIconTitle?: string | null;
  updatedAt: string;
};

export type StaffDogHandling = {
  fighter: boolean;
  rotation: boolean;
  /** Complete handling instruction, once. No preview copy and no silent cut. */
  instruction: string | null;
  fighterIconClass: string | null;
  fighterIconTitle: string | null;
  rotationIconClass: string | null;
  rotationIconTitle: string | null;
};

type ProfileState = { profiles: StaffHandlingProfile[] };

function parseProfiles(value: unknown): ProfileState {
  if (!value || typeof value !== "object") return { profiles: [] };
  const profiles = (value as { profiles?: unknown }).profiles;
  if (!Array.isArray(profiles)) return { profiles: [] };
  return {
    profiles: profiles.filter((profile): profile is StaffHandlingProfile => {
      if (!profile || typeof profile !== "object") return false;
      const row = profile as Partial<StaffHandlingProfile>;
      return typeof row.animalId === "string" && typeof row.updatedAt === "string";
    })
  };
}

function storedComments(comments: FighterRotationComment[]) {
  return comments.flatMap((comment) => {
    const text = comment.text.trim();
    if (!text) return [];
    return [{ kind: comment.kind, text }];
  });
}

export function toStaffHandlingCard(profile: StaffHandlingProfile | null | undefined): StaffDogHandling | null {
  if (!profile || (!profile.fighter && !profile.rotation)) return null;
  const instruction = storedComments(profile.comments)
    .map((comment) => comment.text)
    .join("\n\n");
  return {
    fighter: profile.fighter,
    rotation: profile.rotation,
    instruction: instruction || null,
    fighterIconClass: profile.fighter ? gingrIconFontClass(profile.fighterIconClass) : null,
    fighterIconTitle: profile.fighter ? gingrIconTitle(profile.fighterIconTitle) : null,
    rotationIconClass: profile.rotation ? gingrIconFontClass(profile.rotationIconClass) : null,
    rotationIconTitle: profile.rotation ? gingrIconTitle(profile.rotationIconTitle) : null
  };
}

export function attachStaffHandling<T extends { handling?: StaffDogHandling | null }>(
  sourceDogs: Array<{ gingr_animal_id?: string | null }>,
  projectedDogs: T[],
  profiles: Map<string, StaffHandlingProfile>,
  reveal: boolean
): T[] {
  return projectedDogs.map((dog, index) => {
    const rest = { ...dog };
    delete rest.handling;
    if (!reveal || sourceDogs.length !== projectedDogs.length) return rest;
    const animalId = String(sourceDogs[index]?.gingr_animal_id ?? "").trim();
    const card = animalId ? toStaffHandlingCard(profiles.get(animalId)) : null;
    if (!card) return rest;
    return { ...rest, handling: card };
  });
}

export async function saveStaffHandlingProfile(
  supabase: SupabaseClient,
  profile: Omit<StaffHandlingProfile, "updatedAt">,
  nowMs = Date.now()
) {
  const animalId = profile.animalId.trim();
  if (!animalId || (!profile.fighter && !profile.rotation)) return;
  const current = (await loadAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, parseProfiles, { profiles: [] })) ?? {
    profiles: []
  };
  const next: StaffHandlingProfile = {
    animalId,
    fighter: profile.fighter,
    rotation: profile.rotation,
    comments: storedComments(profile.comments),
    fighterIconClass: profile.fighter ? gingrIconFontClass(profile.fighterIconClass) : null,
    fighterIconTitle: profile.fighter ? gingrIconTitle(profile.fighterIconTitle) : null,
    rotationIconClass: profile.rotation ? gingrIconFontClass(profile.rotationIconClass) : null,
    rotationIconTitle: profile.rotation ? gingrIconTitle(profile.rotationIconTitle) : null,
    updatedAt: new Date(nowMs).toISOString()
  };
  const profiles = [
    next,
    ...current.profiles.filter(
      (row) => row.animalId !== animalId && nowMs - Date.parse(row.updatedAt) < PROFILE_MAX_AGE_MS
    )
  ].slice(0, 200);
  await saveAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, { profiles });
}

/** Remove a handling profile (clears stale Fighter/Rotation row badges). */
export async function clearStaffHandlingProfile(supabase: SupabaseClient, animalId: string, nowMs = Date.now()) {
  const id = animalId.trim();
  if (!id) return;
  const current = (await loadAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, parseProfiles, { profiles: [] })) ?? {
    profiles: []
  };
  const profiles = current.profiles.filter(
    (row) => row.animalId !== id && nowMs - Date.parse(row.updatedAt) < PROFILE_MAX_AGE_MS
  );
  if (profiles.length === current.profiles.length) return;
  await saveAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, { profiles });
}

export type RosterReconcileResult = {
  checkedIn: number;
  upserted: number;
  cleared: number;
  failed: number;
};

/**
 * For dogs presently checked in, refresh handling profiles from current Gingr icons.
 * Does not create FRNOTICE, send messages, or replay historical check-ins.
 */
export async function reconcilePresentStaffHandlingProfiles(
  supabase: SupabaseClient,
  options?: { force?: boolean; nowMs?: number }
): Promise<RosterReconcileResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const { fetchCurrentlyCheckedInDogs, fetchGingrCustomAnimalIcons } = await import("@/lib/gingr-custom-animal-icons");
  const { collectHandlingInstructions } = await import("@/lib/staff/fighter-rotation-notice");
  const dogs = await fetchCurrentlyCheckedInDogs({ force: options?.force === true });
  const presentIds = new Set(dogs.map((dog) => String(dog.animalId ?? "").trim()).filter(Boolean));

  const current = (await loadAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, parseProfiles, { profiles: [] })) ?? {
    profiles: []
  };
  const byId = new Map(current.profiles.map((profile) => [profile.animalId, profile]));
  let upserted = 0;
  let cleared = 0;
  let failed = 0;

  for (const dog of dogs) {
    const animalId = String(dog.animalId ?? "").trim();
    if (!animalId) continue;
    try {
      const icons = await fetchGingrCustomAnimalIcons(animalId);
      const instructions = collectHandlingInstructions(icons, animalId);
      if (!instructions) {
        if (byId.delete(animalId)) cleared += 1;
        continue;
      }
      byId.set(animalId, {
        animalId,
        fighter: instructions.fighter,
        rotation: instructions.rotation,
        comments: storedComments(instructions.comments),
        fighterIconClass: instructions.fighter ? instructions.fighterIconClass : null,
        fighterIconTitle: instructions.fighter ? instructions.fighterIconTitle : null,
        rotationIconClass: instructions.rotation ? instructions.rotationIconClass : null,
        rotationIconTitle: instructions.rotation ? instructions.rotationIconTitle : null,
        updatedAt: new Date(nowMs).toISOString()
      });
      upserted += 1;
    } catch {
      failed += 1;
    }
  }

  // Drop stale profiles for animals that are no longer present and aged rows.
  for (const [animalId, profile] of [...byId.entries()]) {
    if (nowMs - Date.parse(profile.updatedAt) >= PROFILE_MAX_AGE_MS) {
      byId.delete(animalId);
      cleared += 1;
      continue;
    }
    if (!presentIds.has(animalId) && profile.updatedAt) {
      // Keep recent profiles for dogs that briefly leave the checked-in list; only age-filter above.
    }
  }

  const profiles = [...byId.values()]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 200);
  await saveAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, { profiles });
  return { checkedIn: dogs.length, upserted, cleared, failed };
}

/** Throttled background reconcile for staff board reveals. Safe to call on every request. */
export function schedulePresentStaffHandlingReconcile() {
  const now = Date.now();
  if (rosterReconcileInFlight) return rosterReconcileInFlight;
  if (now - rosterReconcileLastAt < ROSTER_RECONCILE_INTERVAL_MS) return null;
  rosterReconcileLastAt = now;
  rosterReconcileInFlight = (async () => {
    try {
      return await reconcilePresentStaffHandlingProfiles(getServiceSupabase());
    } catch {
      return { checkedIn: 0, upserted: 0, cleared: 0, failed: 0 };
    } finally {
      rosterReconcileInFlight = null;
    }
  })();
  return rosterReconcileInFlight;
}

export function resetStaffHandlingRosterReconcileForTests() {
  rosterReconcileInFlight = null;
  rosterReconcileLastAt = 0;
}

export async function loadStaffHandlingProfileMap(supabase: SupabaseClient) {
  const state = (await loadAdminSettingsJsonKey(supabase, STAFF_HANDLING_PROFILES_KEY, parseProfiles, { profiles: [] })) ?? {
    profiles: []
  };
  return new Map(state.profiles.map((profile) => [profile.animalId, profile]));
}

/** Attach staff-only row handling after the public projection. Never write it into the shared cache. */
export async function projectBoardWithStaffHandling(request: Request, source: LiveBoardResponse, projected: LiveBoardResponse) {
  const reveal = await canRevealFighterRotationNotice(request);
  const stripped = {
    ...projected,
    checking_in: attachStaffHandling(source.checking_in, projected.checking_in, new Map(), false),
    checking_out: attachStaffHandling(source.checking_out, projected.checking_out, new Map(), false)
  };
  if (!reveal) return stripped;
  // Backfill profiles for dogs already checked in before v47 without replaying notices.
  void schedulePresentStaffHandlingReconcile();
  try {
    const profiles = await loadStaffHandlingProfileMap(getServiceSupabase());
    return {
      ...projected,
      checking_in: attachStaffHandling(source.checking_in, projected.checking_in, profiles, true),
      checking_out: attachStaffHandling(source.checking_out, projected.checking_out, profiles, true)
    };
  } catch {
    return stripped;
  }
}
