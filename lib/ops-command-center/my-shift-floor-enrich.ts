import type { SupabaseClient } from "@supabase/supabase-js";
import { createGingrClient, unwrapGingrData } from "@/lib/integrations/gingr/client";
import type { FloorDog } from "@/lib/ops-command-center/live-floor";
import { cleanWarning, deepFeedingInstructions, mapFloorDog } from "@/lib/ops-command-center/live-floor";
import { mergeFeedingProfiles } from "@/lib/ops-command-center/gingr-reservation-feeding";
import { fetchGingrFeedingInfoForAnimal } from "@/lib/ops-command-center/my-shift-feeding-gingr";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function feedingFromLiveTransitionRow(row: Record<string, unknown>): string | null {
  const fromNotes = cleanWarning(row.notes);
  if (fromNotes && /feed|meal|cup|kibble|diet|breakfast|dinner|lunch/i.test(fromNotes)) return fromNotes;
  const flags = asRecord(row.flags);
  if (flags) {
    for (const key of ["feeding", "feeding_notes", "feeding_instructions", "meals"]) {
      const cleaned = cleanWarning(flags[key]);
      if (cleaned) return cleaned;
    }
  }
  const raw = asRecord(row.raw_payload);
  if (raw) {
    for (const key of ["feeding_notes", "feeding", "notes"]) {
      const cleaned = cleanWarning(raw[key]);
      if (cleaned && /feed|meal|cup|kibble|diet/i.test(cleaned)) return cleaned;
    }
  }
  return null;
}

function feedingFromAnimalPayload(payload: unknown): string | null {
  const data = unwrapGingrData(payload);
  const record = asRecord(data) ?? asRecord(payload);
  if (!record) return null;
  const deep = deepFeedingInstructions(record);
  if (deep) return deep;
  for (const key of [
    "feeding",
    "feeding_notes",
    "feeding_instructions",
    "meal_plan",
    "meals",
    "diet",
    "dietary_instructions",
    "food_instructions"
  ]) {
    const cleaned = cleanWarning(record[key]);
    if (cleaned) return cleaned;
  }
  const nested = asRecord(record.animal);
  if (nested) {
    for (const key of ["feeding", "feeding_notes", "feeding_instructions"]) {
      const cleaned = cleanWarning(nested[key]);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

async function enrichFromLiveTransition(
  supabase: SupabaseClient,
  dogs: FloorDog[]
): Promise<FloorDog[]> {
  const animalIds = [...new Set(dogs.map((dog) => dog.animalId).filter(Boolean))];
  if (!animalIds.length) return dogs;

  const { data } = await supabase
    .from("live_transition_dogs")
    .select("gingr_animal_id, notes, flags, raw_payload, photo_url")
    .in("gingr_animal_id", animalIds)
    .eq("hidden", false);

  const feedingByAnimal = new Map<string, string>();
  const photoByAnimal = new Map<string, string>();
  for (const row of data || []) {
    const record = row as Record<string, unknown>;
    const animalId = String(record.gingr_animal_id || "");
    if (!animalId) continue;
    const feeding = feedingFromLiveTransitionRow(record);
    if (feeding && !feedingByAnimal.has(animalId)) feedingByAnimal.set(animalId, feeding);
    const photo = cleanWarning(record.photo_url);
    if (photo && !photoByAnimal.has(animalId)) photoByAnimal.set(animalId, photo);
  }

  return dogs.map((dog) => ({
    ...dog,
    feedingInstructions: dog.feedingInstructions ?? feedingByAnimal.get(dog.animalId) ?? null,
    photoUrl: dog.photoUrl ?? photoByAnimal.get(dog.animalId) ?? null
  }));
}

async function enrichFromGingrAnimals(dogs: FloorDog[]): Promise<FloorDog[]> {
  const client = createGingrClient();
  if (!client.config.apiKey) return dogs;
  const targets = dogs.filter((dog) => !dog.feedingInstructions).slice(0, 12);
  if (!targets.length) return dogs;

  const byAnimalId = new Map(dogs.map((dog) => [dog.animalId, { ...dog }]));
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, targets.length) }, async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      const dog = targets[index];
      try {
        const payload = await client.getAnimal(dog.animalId);
        const feeding = feedingFromAnimalPayload(payload);
        if (feeding) {
          const row = byAnimalId.get(dog.animalId);
          if (row) row.feedingInstructions = feeding;
        }
      } catch {
        // Best-effort enrichment only.
      }
    }
  });
  await Promise.all(workers);
  return dogs.map((dog) => byAnimalId.get(dog.animalId) ?? dog);
}

function needsFeedingEnrichment(dog: FloorDog): boolean {
  return !dog.feedingProfile && !dog.feedingInstructions;
}

async function enrichFromReservationDetail(dogs: FloorDog[]): Promise<FloorDog[]> {
  const client = createGingrClient();
  if (!client.config.apiKey) return dogs;
  const targets = dogs.filter((dog) => needsFeedingEnrichment(dog) || !dog.feedingProfile).slice(0, 8);
  if (!targets.length) return dogs;

  const byReservation = new Map(dogs.map((dog) => [dog.reservationId, { ...dog }]));
  for (const dog of targets) {
    try {
      const raw = await client.getReservationById(dog.reservationId);
      if (!raw) continue;
      const mapped = mapFloorDog(raw);
      if (!mapped) continue;
      const row = byReservation.get(dog.reservationId);
      if (!row) continue;
      row.feedingProfile = mergeFeedingProfiles(row.feedingProfile, mapped.feedingProfile);
      if (mapped.feedingInstructions) row.feedingInstructions = mapped.feedingInstructions;
    } catch {
      // best-effort only
    }
  }
  return dogs.map((dog) => byReservation.get(dog.reservationId) ?? dog);
}

async function enrichFromGingrFeedingInfo(dogs: FloorDog[]): Promise<FloorDog[]> {
  const targets = dogs.filter((dog) => !dog.feedingProfile).slice(0, 6);
  if (!targets.length) return dogs;
  const byAnimal = new Map(dogs.map((dog) => [dog.animalId, { ...dog }]));
  await Promise.all(
    targets.map(async (dog) => {
      const profile = await fetchGingrFeedingInfoForAnimal(dog.animalId);
      if (!profile) return;
      const row = byAnimal.get(dog.animalId);
      if (!row) return;
      row.feedingProfile = mergeFeedingProfiles(row.feedingProfile, profile);
      if (!row.feedingInstructions && profile.feedingInstructions) {
        row.feedingInstructions = profile.feedingInstructions;
      }
    })
  );
  return dogs.map((dog) => byAnimal.get(dog.animalId) ?? dog);
}

/** Reuse existing Gingr + live_transition sources; no writeback. */
export async function enrichOnSiteCareFields(
  supabase: SupabaseClient,
  dogs: FloorDog[]
): Promise<FloorDog[]> {
  if (!dogs.length) return dogs;
  const fromBoard = await enrichFromLiveTransition(supabase, dogs);
  const fromAnimals = await enrichFromGingrAnimals(fromBoard);
  const fromReservations = await enrichFromReservationDetail(fromAnimals);
  return enrichFromGingrFeedingInfo(fromReservations);
}