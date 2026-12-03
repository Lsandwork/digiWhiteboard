import type { AdminSession } from "@/lib/admin/session";
import { isAdminUserUuid } from "@/lib/admin/users";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { isDemoIdentity } from "@/lib/demo/policy";
import type { getServiceSupabase } from "@/lib/supabase/server";

/**
 * Brecken rows are owned by public.admin_users.id.
 *
 * A verified staff cookie can omit that id. The env Super Admin login still
 * returns ok when its short database attach times out, and
 * sessionFromCookieHeader keeps the first valid token even when that token
 * has no id. Map the signed session onto that person's existing admin_users
 * row. staff_directory is not required, and no admin_users row is inserted.
 * Do not borrow another account's id, and do not let a demo session own a
 * real assessment.
 */
export const BRECKEN_UNLINKED_STAFF_MESSAGE =
  "Your active staff account is not linked to a RuffOps user record.";
export const BRECKEN_UNLINKED_DOG_MESSAGE = "Dog search requires a linked staff account.";

const EMAIL_MATCH_LIMIT = 25;

type Db = ReturnType<typeof getServiceSupabase>;
type StaffIdentityRow = { id: string; email: string; status: string };

function unlinked(message: string): never {
  throw new BreckenRequestError(message, 403);
}

function exactEmailPattern(email: string) {
  // PostgREST ilike treats `_`, `%`, and `*` as wildcards. Escape them so
  // jane_doe@fitdog.com matches that address only.
  return email.replace(/[\\%_*]/g, (character) => `\\${character}`);
}

function emailsMatch(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function isMissingRow(error: { code?: string } | null) {
  return error?.code === "PGRST116";
}

async function staffRowById(db: Db, id: string) {
  const { data, error } = await db
    .from("admin_users")
    .select("id, email, status")
    .eq("id", id)
    .maybeSingle();
  if (error && !isMissingRow(error)) throw new Error("Unable to verify the staff account.");
  return (data as StaffIdentityRow | null) ?? null;
}

async function activeStaffIdsByEmail(db: Db, email: string, message: string) {
  // ilike is case-insensitive. Wildcards are escaped, and the result is still
  // checked for an exact address. A truncated page fails closed.
  const { data, error } = await db
    .from("admin_users")
    .select("id, email, status")
    .ilike("email", exactEmailPattern(email))
    .limit(EMAIL_MATCH_LIMIT);
  if (error) throw new Error("Unable to verify the staff account.");
  const rows = (data ?? []) as StaffIdentityRow[];
  if (rows.length >= EMAIL_MATCH_LIMIT) unlinked(message);
  return [
    ...new Set(
      rows
        .filter((row) => row.status === "active" && emailsMatch(row.email, email))
        .map((row) => row.id)
    )
  ];
}

export async function resolveBreckenStaffId(
  db: Db,
  session: AdminSession,
  message = BRECKEN_UNLINKED_STAFF_MESSAGE
) {
  if (isDemoIdentity(session)) unlinked(message);
  const email = session.email?.trim().toLowerCase();
  if (!email) unlinked(message);

  const cookieId = session.adminUserId?.trim() ?? "";
  if (isAdminUserUuid(cookieId)) {
    const row = await staffRowById(db, cookieId);
    // A signed id names one account. Do not fall back to email: that would
    // attach a deleted or disabled account's session to a different person.
    if (!row || row.status !== "active" || !emailsMatch(row.email, email)) unlinked(message);
    return row.id;
  }

  const ids = await activeStaffIdsByEmail(db, email, message);
  if (ids.length !== 1) unlinked(message);
  return ids[0];
}
