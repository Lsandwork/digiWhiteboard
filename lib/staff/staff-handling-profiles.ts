import { loadAdminSettingsJsonKey, saveAdminSettingsJsonKey } from "@/lib/admin/settings-json-store";
import type { LiveBoardResponse } from "@/lib/types";
import type { FighterRotationComment } from "@/lib/staff/fighter-rotation-notice";
import { canRevealFighterRotationNotice } from "@/lib/staff/fighter-rotation-privacy";
import { getServiceSupabase } from "@/lib/supabase/server";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export const STAFF_HANDLING_PROFILES_KEY = "staff_handling_profiles";
const PROFILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SUMMARY_MAX = 96;
const DETAIL_MAX = 500;

export type StaffHandlingProfile = {
  animalId: string;
  fighter: boolean;
  rotation: boolean;
  comments: FighterRotationComment[];
  updatedAt: string;
};

export type StaffDogHandling = {
  fighter: boolean;
  rotation: boolean;
  summary: string | null;
  detail: string | null;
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

export function toStaffHandlingCard(profile: StaffHandlingProfile | null | undefined): StaffDogHandling | null {
  if (!profile || (!profile.fighter && !profile.rotation)) return null;
  const text = profile.comments
    .map((comment) => comment.text.trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, DETAIL_MAX);
  const summary = text ? text.slice(0, SUMMARY_MAX) : null;
  return {
    fighter: profile.fighter,
    rotation: profile.rotation,
    summary,
    detail: text.length > SUMMARY_MAX ? text : null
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
    comments: profile.comments.slice(0, 4).map((comment) => ({
      kind: comment.kind,
      text: comment.text.trim().slice(0, 400)
    })),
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

async function loadProfileMap(supabase: SupabaseClient) {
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
  try {
    const profiles = await loadProfileMap(getServiceSupabase());
    return {
      ...projected,
      checking_in: attachStaffHandling(source.checking_in, projected.checking_in, profiles, true),
      checking_out: attachStaffHandling(source.checking_out, projected.checking_out, profiles, true)
    };
  } catch {
    return stripped;
  }
}
