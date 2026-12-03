/**
 * Settings split: per-key reads, write-up document access, and migration 121.
 *
 * The SQL section runs only against a disposable local Postgres:
 *   docker run -d --rm --name ruffops-settings-split -e POSTGRES_PASSWORD=localtestonly \
 *     -p 127.0.0.1:55433:5432 postgres:17
 *   ADMIN_SETTINGS_SPLIT_TEST_URL=postgres://postgres:localtestonly@127.0.0.1:55433/postgres \
 *     npx tsx scripts/test-admin-settings-split.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { invalidateTtlCache } from "../lib/server-ttl-cache";
import {
  projectAdminSettingPaths,
  readAdminSettingEntries,
  resetAdminSettingEntriesProbeForTests
} from "../lib/admin/settings-entries";
import { loadAdminSettings } from "../lib/admin/settings";
import { loadAdminSettingsJsonPointers } from "../lib/admin/settings-json-store";
import {
  decodeWriteUpBase64,
  getWriteUpPdfBytes,
  resetWriteUpDocumentProbeForTests,
  saveWriteUpAttachment
} from "../lib/staff/write-up-pdf-store";

const migrationPath = resolve(process.cwd(), "supabase/migrations/121_admin_settings_split_documents.sql");
const migrationSql = readFileSync(migrationPath, "utf8");

function resetCaches() {
  resetAdminSettingEntriesProbeForTests();
  resetWriteUpDocumentProbeForTests();
  invalidateTtlCache("settings:");
  invalidateTtlCache("admin-settings:key:");
}

async function main() {
{
  const projected = projectAdminSettingPaths(
    {
      staff_admin_ops: {
        active_issues: [{ id: "issue-1" }],
        crossover_messages: ["CROSSOVER_SECRET_MARKER"]
      },
      timezone: "America/Los_Angeles"
    },
    [
      { alias: "issues", path: "staff_admin_ops->active_issues" },
      { alias: "zone", path: "timezone" }
    ]
  );
  assert.deepEqual(projected.issues, [{ id: "issue-1" }]);
  assert.equal(projected.zone, "America/Los_Angeles");
  assert.equal(JSON.stringify(projected).includes("CROSSOVER_SECRET_MARKER"), false);
}

{
  const original = Buffer.from("%PDF-test");
  const decoded = decodeWriteUpBase64(original.toString("base64").replace(/(.{8})/g, "$1\n"));
  assert.ok(decoded);
  assert.equal(Buffer.compare(decoded, original), 0);
}

{
  resetCaches();
  const calls: string[] = [];
  const supabase = {
    from(table: string) {
      calls.push(table);
      return {
        select() {
          return {
            in() {
              return Promise.resolve({
                data: [{ setting_key: "timezone", value: "UTC" }],
                error: null
              });
            }
          };
        }
      };
    }
  };
  const settings = await loadAdminSettings(supabase as never);
  assert.equal(settings.timezone, "UTC");
  assert.equal(settings.business_display_name, "Fitdog");
  assert.deepEqual(calls, ["admin_setting_entries"]);
  const again = await loadAdminSettings(supabase as never);
  assert.equal(again.timezone, "UTC");
  assert.deepEqual(calls, ["admin_setting_entries"]);
}

{
  resetCaches();
  const calls: string[] = [];
  const supabase = {
    from(table: string) {
      calls.push(`${table}`);
      if (table === "admin_setting_entries") {
        return {
          select() {
            return {
              in() {
                return Promise.resolve({
                  data: null,
                  error: {
                    code: "PGRST205",
                    message: "Could not find the table admin_setting_entries in the schema cache"
                  }
                });
              }
            };
          }
        };
      }
      return {
        select(columns: string) {
          calls.push(columns);
          return {
            eq() {
              return {
                maybeSingle() {
                  return Promise.resolve({ data: { timezone: "America/Chicago" }, error: null });
                }
              };
            }
          };
        }
      };
    }
  };
  const settings = await loadAdminSettings(supabase as never);
  assert.equal(settings.timezone, "America/Chicago");
  assert.equal(calls.filter((call) => call === "admin_setting_entries").length, 1);
  assert.equal(calls.some((call) => call.includes("settings->timezone")), true);
  invalidateTtlCache("settings:");
  await loadAdminSettings(supabase as never);
  assert.equal(calls.filter((call) => call === "admin_setting_entries").length, 1);
}

{
  resetCaches();
  const ready = await readAdminSettingEntries(
    {
      from() {
        return {
          select() {
            return { in: () => Promise.resolve({ data: [], error: null }) };
          }
        };
      }
    } as never,
    ["timezone"]
  );
  assert.equal(ready.status, "ready");
  if (ready.status === "ready") assert.equal("timezone" in ready.values, false);
}

{
  resetCaches();
  const supabase = {
    rpc() {
      return Promise.resolve({
        data: { issues: [{ id: "issue-1" }] },
        error: null
      });
    },
    from() {
      throw new Error("pointer read should not touch admin_settings");
    }
  };
  const row = await loadAdminSettingsJsonPointers(supabase as never, [
    { alias: "issues", path: "staff_admin_ops->active_issues" }
  ]);
  assert.deepEqual(row?.issues, [{ id: "issue-1" }]);
}

{
  resetCaches();
  const calls: string[] = [];
  const pdf = Buffer.from("%PDF-stored");
  const supabase = {
    rpc(name: string) {
      calls.push(name);
      if (name !== "get_admin_write_up_document") {
        return Promise.resolve({ data: null, error: { code: "PGRST202", message: name } });
      }
      return Promise.resolve({
        data: {
          filename: "notice.pdf",
          content_type: "application/pdf",
          generated_at: "2026-12-02T00:00:00.000Z",
          pdf_base64: pdf.toString("base64")
        },
        error: null
      });
    },
    from() {
      throw new Error("document read should not scan admin_settings");
    }
  };
  const loaded = await getWriteUpPdfBytes(supabase as never, "report-1");
  assert.ok(loaded);
  assert.equal(loaded.filename, "notice.pdf");
  assert.equal(Buffer.compare(loaded.bytes, pdf), 0);
  assert.deepEqual(calls, ["get_admin_write_up_document"]);
}

{
  resetCaches();
  const calls: string[] = [];
  const supabase = {
    rpc(name: string) {
      calls.push(name);
      if (name === "save_admin_write_up_document") {
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: { code: "PGRST202", message: name } });
    },
    from() {
      throw new Error("document save should not rewrite admin_settings");
    }
  };
  const saved = await saveWriteUpAttachment(supabase as never, "report-2", Buffer.from("%PDF-new"), {
    filename: "notice.pdf",
    contentType: "application/pdf"
  });
  assert.equal(saved.filename, "notice.pdf");
  assert.deepEqual(calls, ["save_admin_write_up_document"]);
}

{
  resetCaches();
  const calls: string[] = [];
  const supabase = {
    rpc(name: string) {
      calls.push(name);
      return Promise.resolve({ data: null, error: { code: "PGRST202", message: `${name} is not in the schema cache` } });
    },
    from(table: string) {
      calls.push(table);
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle() {
                  return Promise.resolve({
                    data: {
                      write_up_pdfs: {
                        records: [
                          {
                            report_id: "legacy-1",
                            filename: "old.pdf",
                            pdf_base64: Buffer.from("%PDF-legacy").toString("base64"),
                            content_type: "application/pdf",
                            generated_at: "2026-01-01T00:00:00.000Z",
                            hr_tracked: true
                          }
                        ]
                      }
                    },
                    error: null
                  });
                }
              };
            }
          };
        }
      };
    }
  };
  const loaded = await getWriteUpPdfBytes(supabase as never, "legacy-1");
  assert.ok(loaded);
  assert.equal(Buffer.compare(loaded.bytes, Buffer.from("%PDF-legacy")), 0);
  assert.equal(calls.includes("admin_settings"), true);
}

{
  assert.match(migrationSql, /create table if not exists public\.admin_setting_entries/);
  assert.match(migrationSql, /create table if not exists public\.admin_write_up_documents/);
  assert.match(migrationSql, /enable row level security/);
  assert.match(migrationSql, /using \(false\)/);
  assert.match(migrationSql, /with check \(false\)/);
  assert.match(migrationSql, /revoke all on table public\.admin_setting_entries from public, anon, authenticated/);
  assert.match(migrationSql, /revoke all on table public\.admin_write_up_documents from public, anon, authenticated/);
  assert.match(migrationSql, /grant select, insert, update, delete on table public\.admin_setting_entries to service_role/);
  assert.match(migrationSql, /grant execute on function public\.get_admin_write_up_document\(text\) to service_role/);
  assert.match(migrationSql, /on conflict \(setting_key\) do nothing/);
  assert.match(migrationSql, /on conflict \(report_id\) do nothing/);
  assert.match(migrationSql, /security invoker/);
  assert.doesNotMatch(migrationSql, /grant\s+[^;]*\s+to\s+anon/i);
  assert.doesNotMatch(migrationSql, /grant\s+[^;]*\s+to\s+authenticated/i);
  assert.doesNotMatch(migrationSql, /delete from public\.admin_settings/i);
  assert.doesNotMatch(migrationSql, /alter table public\.live_transition_dogs/i);
  assert.doesNotMatch(migrationSql, /storage\.buckets/i);
  const executable = migrationSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  assert.equal(executable.includes("settings - 'write_up_pdfs'"), false);
  assert.equal(executable.includes("live_transition_dogs"), false);
  assert.equal(executable.includes("supabase_realtime"), false);
}

async function scalar<T>(client: Client, query: string, params: unknown[] = []) {
  const { rows } = await client.query(query, params);
  return Object.values(rows[0])[0] as T;
}

async function expectDenied(client: Client, role: string, statement: string, label: string) {
  await client.query("begin");
  try {
    await client.query(`set local role ${role}`);
    await client.query(statement);
    assert.fail(`${label}: expected permission denial for ${role}`);
  } catch (error) {
    const code = (error as { code?: string }).code;
    assert.equal(code, "42501", `${label}: expected 42501, got ${code} ${(error as Error).message}`);
  } finally {
    await client.query("rollback");
  }
}

async function runMigrationFixture() {
  const url = process.env.ADMIN_SETTINGS_SPLIT_TEST_URL;
  if (!url) {
    console.log("ADMIN_SETTINGS_SPLIT_TEST_URL not set; skipped local migration fixture.");
    return;
  }
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error(`Refusing to run migration 121 against non-local host: ${host}`);
  }

  const originalPdf = Buffer.from("%PDF-archive");
  const replacementPdf = Buffer.from("%PDF-replacement");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("drop schema if exists public cascade");
    await client.query("create schema public");
    await client.query("grant usage on schema public to public");
    await client.query(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
      end $$;
    `);
    await client.query(`
      create table public.admin_settings (
        id text primary key,
        settings jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now()
      );
      create table public.live_transition_dogs (
        id uuid primary key,
        animal_name text,
        photo_url text,
        reservation_type text,
        status_started_at timestamptz,
        display_until timestamptz,
        updated_at timestamptz,
        owner_name text,
        raw_payload jsonb,
        notes text
      );
      revoke all on table public.live_transition_dogs from public, anon, authenticated;
      grant select (
        animal_name, photo_url, reservation_type, status_started_at, display_until, updated_at
      ) on public.live_transition_dogs to anon, authenticated;
    `);
    const beforeGrants = await client.query(
      `select grantee, column_name, privilege_type
       from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'live_transition_dogs'
         and grantee in ('anon', 'authenticated')
       order by 1, 2, 3`
    );
    await client.query(
      `insert into public.admin_settings (id, settings)
       values ('default', $1::jsonb)`,
      [
        JSON.stringify({
          timezone: "America/Los_Angeles",
          staff_admin_ops: {
            _revision: 3,
            active_issues: [{ id: "issue-1" }],
            crossover_messages: ["CROSSOVER_SECRET_MARKER"]
          },
          write_up_pdfs: {
            records: [
              {
                report_id: "report-archive",
                filename: "archive.pdf",
                content_type: "application/pdf",
                generated_at: "2026-12-01T00:00:00.000Z",
                uploaded: false,
                hr_tracked: true,
                pdf_base64: originalPdf.toString("base64")
              }
            ]
          }
        })
      ]
    );

    await client.query(migrationSql);

    const afterGrants = await client.query(
      `select grantee, column_name, privilege_type
       from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'live_transition_dogs'
         and grantee in ('anon', 'authenticated')
       order by 1, 2, 3`
    );
    assert.deepEqual(afterGrants.rows, beforeGrants.rows);
    assert.equal(
      await scalar<boolean>(
        client,
        `select has_column_privilege('anon', 'public.live_transition_dogs', 'owner_name', 'SELECT')`
      ),
      false
    );
    assert.equal(
      await scalar<boolean>(
        client,
        `select has_column_privilege('anon', 'public.live_transition_dogs', 'animal_name', 'SELECT')`
      ),
      true
    );

    assert.equal(await scalar<boolean>(client, `select relrowsecurity from pg_class where relname = 'admin_setting_entries'`), true);
    assert.equal(
      await scalar<boolean>(client, `select relrowsecurity from pg_class where relname = 'admin_write_up_documents'`),
      true
    );
    assert.equal(
      await scalar<boolean>(client, `select has_table_privilege('anon', 'public.admin_setting_entries', 'SELECT')`),
      false
    );
    assert.equal(
      await scalar<boolean>(client, `select has_table_privilege('authenticated', 'public.admin_write_up_documents', 'SELECT')`),
      false
    );
    assert.equal(
      await scalar<boolean>(client, `select has_table_privilege('service_role', 'public.admin_setting_entries', 'SELECT')`),
      true
    );
    for (const fn of [
      "public.read_admin_setting_paths(jsonb)",
      "public.get_admin_write_up_document(text)",
      "public.save_admin_write_up_document(text, text, text, timestamptz, boolean, text)",
      "public.patch_admin_settings_json(text, jsonb)"
    ]) {
      assert.equal(await scalar<boolean>(client, `select has_function_privilege('anon', $1, 'EXECUTE')`, [fn]), false, fn);
      assert.equal(
        await scalar<boolean>(client, `select has_function_privilege('service_role', $1, 'EXECUTE')`, [fn]),
        true,
        fn
      );
    }

    const archived = await scalar<string>(
      client,
      `select settings->'write_up_pdfs'->'records'->0->>'pdf_base64' from public.admin_settings where id = 'default'`
    );
    assert.equal(archived, originalPdf.toString("base64"));
    const copied = await scalar<string>(
      client,
      `select encode(body_bytes, 'base64') from public.admin_write_up_documents where report_id = 'report-archive'`
    );
    assert.equal(copied.replace(/\s/g, ""), originalPdf.toString("base64"));
    assert.equal(
      await scalar<boolean>(
        client,
        `select position('pdf_base64' in value::text) = 0 from public.admin_setting_entries where setting_key = 'write_up_pdfs'`
      ),
      true
    );
    assert.equal(
      await scalar<string>(client, `select value #>> '{}' from public.admin_setting_entries where setting_key = 'timezone'`),
      "America/Los_Angeles"
    );

    const paths = await scalar<Record<string, unknown>>(
      client,
      `select public.read_admin_setting_paths($1::jsonb)`,
      [
        JSON.stringify([
          { alias: "issues", setting_key: "staff_admin_ops", subpath: ["active_issues"] },
          { alias: "zone", setting_key: "timezone", subpath: [] }
        ])
      ]
    );
    assert.equal(JSON.stringify(paths).includes("CROSSOVER_SECRET_MARKER"), false);
    assert.equal((paths as { zone?: string }).zone, "America/Los_Angeles");

    await client.query(`select public.patch_admin_settings_json('timezone', $1::jsonb)`, ['"UTC"']);
    assert.equal(
      await scalar<string>(client, `select value #>> '{}' from public.admin_setting_entries where setting_key = 'timezone'`),
      "UTC"
    );
    assert.equal(
      await scalar<string>(client, `select settings->>'timezone' from public.admin_settings where id = 'default'`),
      "UTC"
    );
    assert.equal(
      await scalar<string>(
        client,
        `select settings->'write_up_pdfs'->'records'->0->>'pdf_base64' from public.admin_settings where id = 'default'`
      ),
      originalPdf.toString("base64")
    );

    const revision = await scalar<string>(
      client,
      `select public.patch_admin_settings_json_if_revision('staff_admin_ops', 3, $1::jsonb)::text`,
      [JSON.stringify({ _revision: 4, active_issues: [{ id: "issue-2" }] })]
    );
    assert.equal(revision, "4");
    const stale = await scalar<string>(
      client,
      `select public.patch_admin_settings_json_if_revision('staff_admin_ops', 3, $1::jsonb)::text`,
      [JSON.stringify({ _revision: 5, active_issues: [] })]
    );
    assert.equal(stale, "-1");

    await client.query("begin");
    await client.query("set local role service_role");
    const visible = await client.query(
      `select encode(body_bytes, 'escape') as body from public.admin_write_up_documents where report_id = 'report-archive'`
    );
    assert.equal(visible.rows[0].body, "%PDF-archive");
    await client.query(
      `select public.save_admin_write_up_document($1, $2, $3, $4::timestamptz, $5, $6)`,
      ["report-new", "new.pdf", "application/pdf", "2026-12-02T00:00:00.000Z", false, replacementPdf.toString("base64")]
    );
    const fetched = await client.query(`select public.get_admin_write_up_document($1) as doc`, ["report-new"]);
    const doc = fetched.rows[0].doc as { filename: string; pdf_base64: string };
    assert.equal(doc.filename, "new.pdf");
    assert.equal(doc.pdf_base64.replace(/\s/g, ""), replacementPdf.toString("base64"));
    await client.query("commit");

    assert.equal(
      await scalar<string>(
        client,
        `select settings->'write_up_pdfs'->'records'->0->>'pdf_base64' from public.admin_settings where id = 'default'`
      ),
      originalPdf.toString("base64")
    );

    await expectDenied(client, "anon", "select * from public.admin_setting_entries", "anon entries");
    await expectDenied(client, "anon", "select * from public.admin_write_up_documents", "anon documents");
    await expectDenied(
      client,
      "authenticated",
      "select public.get_admin_write_up_document('report-archive')",
      "authenticated document rpc"
    );
    console.log("migration 121 local fixture passed");
  } finally {
    await client.end();
  }
}

await runMigrationFixture();
console.log("admin settings split tests passed");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
});
