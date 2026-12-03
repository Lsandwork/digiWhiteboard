import assert from "node:assert/strict";
import { BreckenRequestError } from "../lib/brecken/assessment-input";
import {
  BRECKEN_UNLINKED_DOG_MESSAGE,
  BRECKEN_UNLINKED_STAFF_MESSAGE,
  resolveBreckenStaffId
} from "../lib/brecken/staff-identity";
import type { getServiceSupabase } from "../lib/supabase/server";

type Row = { id: string; email: string; status: string };
type Db = ReturnType<typeof getServiceSupabase>;

function fakeDb(rows: Row[], options?: { error?: { message: string; code?: string }; onIlike?: (pattern: string) => void }) {
  return {
    from(table: string) {
      assert.equal(table, "admin_users");
      const filters: Array<(row: Row) => boolean> = [];
      let max = rows.length;
      const run = () => rows.filter((row) => filters.every((filter) => filter(row))).slice(0, max);
      const builder = {
        select() { return builder; },
        eq(column: keyof Row, value: string) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        ilike(column: keyof Row, value: string) {
          options?.onIlike?.(value);
          const literal = value.replace(/\\([\\%_*])/g, "$1");
          filters.push((row) => row[column].toLowerCase() === literal.toLowerCase());
          return builder;
        },
        limit(count: number) {
          max = count;
          return builder;
        },
        maybeSingle: async () => {
          if (options?.error) return { data: null, error: options.error };
          const found = run();
          return { data: found.length === 1 ? found[0] : null, error: found.length === 1 ? null : { code: "PGRST116" } };
        },
        then(onFulfilled: (value: { data: Row[] | null; error: { message?: string; code?: string } | null }) => unknown, onRejected?: (reason: unknown) => unknown) {
          return Promise.resolve(options?.error ? { data: null, error: options.error } : { data: run(), error: null }).then(onFulfilled, onRejected);
        }
      };
      return builder;
    }
  } as unknown as Db;
}

async function rejectsUnlinked(run: Promise<string>, message = BRECKEN_UNLINKED_STAFF_MESSAGE) {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof BreckenRequestError);
    assert.equal(error.status, 403);
    assert.equal(error.message, message);
    return true;
  });
}

const active = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

async function main() {
await resolveBreckenStaffId(
  fakeDb([{ id: active, email: "staff@ruffops.test", status: "active" }]),
  { email: "staff@ruffops.test", role: "owner_admin" }
).then((id) => assert.equal(id, active));

await resolveBreckenStaffId(
  fakeDb([{ id: active, email: "Staff@RuffOps.test", status: "active" }]),
  { email: "staff@ruffops.test", adminUserId: active, role: "trainer" }
).then((id) => assert.equal(id, active));

let lookedUpByEmail = false;
await resolveBreckenStaffId(
  fakeDb([{ id: active, email: "staff@ruffops.test", status: "active" }], { onIlike: () => { lookedUpByEmail = true; } }),
  { email: "staff@ruffops.test", adminUserId: active, role: "owner_admin" }
);
assert.equal(lookedUpByEmail, false, "a signed admin_users id is not remapped by email");

await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: active, email: "staff@ruffops.test", status: "disabled" }]),
  { email: "staff@ruffops.test", role: "owner_admin" }
));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: active, email: "staff@ruffops.test", status: "disabled" }]),
  { email: "staff@ruffops.test", adminUserId: active, role: "owner_admin" }
));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([
    { id: active, email: "staff@ruffops.test", status: "active" },
    { id: other, email: "Staff@ruffops.test", status: "active" }
  ]),
  { email: "staff@ruffops.test", role: "owner_admin" }
));
await rejectsUnlinked(resolveBreckenStaffId(fakeDb([]), { email: "missing@ruffops.test", role: "owner_admin" }));
await rejectsUnlinked(
  resolveBreckenStaffId(fakeDb([]), { email: "missing@ruffops.test", role: "owner_admin" }, BRECKEN_UNLINKED_DOG_MESSAGE),
  BRECKEN_UNLINKED_DOG_MESSAGE
);
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: other, email: "real@ruffops.test", status: "active" }]),
  { email: "real@ruffops.test", adminUserId: active, role: "owner_admin" }
));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: active, email: "other@ruffops.test", status: "active" }]),
  { email: "staff@ruffops.test", adminUserId: active, role: "owner_admin" }
));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: active, email: "owner@demo.com", status: "active" }]),
  { email: "owner@demo.com", adminUserId: active, role: "owner_admin", isDemo: true }
));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb([{ id: active, email: "investor@demo.com", status: "active" }]),
  { email: "investor@demo.com", role: "owner_admin" }
));

await resolveBreckenStaffId(
  fakeDb([
    { id: active, email: "jane_doe@ruffops.test", status: "active" },
    { id: other, email: "janeXdoe@ruffops.test", status: "active" }
  ], { onIlike: (pattern) => { assert.equal(pattern, "jane\\_doe@ruffops.test"); } }),
  { email: "jane_doe@ruffops.test", role: "daycare" }
).then((id) => assert.equal(id, active));

const truncated = Array.from({ length: 25 }, (_, index) => ({
  id: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`,
  email: `person${index}@ruffops.test`,
  status: "active"
}));
await rejectsUnlinked(resolveBreckenStaffId(
  fakeDb(truncated),
  { email: "a_b@ruffops.test", role: "owner_admin" }
));

await assert.rejects(
  resolveBreckenStaffId(fakeDb([], { error: { message: "timeout", code: "57014" } }), { email: "staff@ruffops.test", adminUserId: active, role: "owner_admin" }),
  (error: unknown) => {
    assert.ok(!(error instanceof BreckenRequestError));
    assert.match(error instanceof Error ? error.message : "", /verify the staff account/);
    return true;
  }
);

console.log("Brecken staff identity mapping passed.");
}

void main();
