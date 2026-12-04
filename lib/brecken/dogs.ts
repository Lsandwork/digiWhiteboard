import type { AdminSession } from "@/lib/admin/session";
import { accessFromLegacyRole, hasPermission } from "@/lib/admin/permissions";
import { getUserAccess } from "@/lib/admin/user-access";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { BRECKEN_UNLINKED_DOG_MESSAGE, resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

type Db = ReturnType<typeof getServiceSupabase>;

async function requireDogDirectoryAccess(db: Db, session: AdminSession) {
  const userId = await resolveBreckenStaffId(db, session, BRECKEN_UNLINKED_DOG_MESSAGE);
  const access = (await getUserAccess(db, userId, session.role, session.email)) ??
    accessFromLegacyRole(null, session.email, session.role);
  if (!hasPermission(access, "view_ops_dog_profile")) {
    throw new BreckenRequestError("Your role cannot access the dog directory.", 403);
  }
}

export async function searchBreckenDogs(session: AdminSession, term: string) {
  const db = getServiceSupabase();
  await requireDogDirectoryAccess(db, session);
  const name = term.trim();
  if (name.length < 2) return [];
  if (name.length > 80 || /[%_*\\]/.test(name)) throw new BreckenRequestError("Enter up to 80 characters of a dog’s name.");
  const { data, error } = await db.from("ops_dogs").select("id, name, breed, gingr_animal_id").ilike("name", `%${name}%`).order("name").order("id").limit(15);
  if (error) throw new Error("Unable to search operational dog records.");
  return (data ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name).slice(0, 160),
    breed: row.breed ? String(row.breed).slice(0, 120) : null,
    gingrAnimalId: row.gingr_animal_id ? String(row.gingr_animal_id) : null
  }));
}

export async function resolveBreckenDog(db: Db, session: AdminSession, dogExternalId: string) {
  const id = breckenUuid(dogExternalId, "dog selection");
  if (!id) return null;
  await requireDogDirectoryAccess(db, session);
  const { data, error } = await db.from("ops_dogs").select("id, name, gingr_animal_id").eq("id", id).maybeSingle();
  if (error) throw new Error("Unable to verify the selected dog.");
  if (!data) throw new BreckenRequestError("The selected dog is no longer available. Select another dog.", 404);
  return { id: String(data.id), name: String(data.name).slice(0, 160), gingrAnimalId: data.gingr_animal_id ? String(data.gingr_animal_id) : null };
}

