/**
 * Disposable local Postgres only. Not hosted staging and not production.
 *
 * Proves migration 120 against synthetic rows that contain contact markers:
 *   * anon and authenticated cannot read those markers through SQL or PostgREST
 *   * a visible row is returned, so an empty table is not a pass
 *   * pgoutput on supabase_realtime sees the marker while the table is published
 *     and sees nothing after 120 drops the table
 *   * the secure fallback keeps the confidential columns closed
 *
 *   LIVE_TRANSITION_LOCAL_URL=postgres://postgres:<password>@127.0.0.1:5432/postgres \
 *   POSTGREST_BIN=/tmp/postgrest \
 *     npm run test:live-transition-local-grants
 *
 * Refuses any host other than localhost. Not part of CI.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { Client } from "pg";
import { LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS } from "../lib/live-transition-public";

const url = process.env.LIVE_TRANSITION_LOCAL_URL;
if (!url) {
  console.log("LIVE_TRANSITION_LOCAL_URL not set; skipping (needs disposable local Postgres).");
  process.exit(0);
}
const host = new URL(url).hostname;
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  console.error(`Refusing to run local grant tests against non-local host: ${host}`);
  process.exit(1);
}

const root = process.cwd();
const migration = readFileSync(resolve(root, "supabase/migrations/120_live_transition_dogs_public_read.sql"), "utf8");
const fallback = readFileSync(resolve(root, "supabase/rollbacks/120_live_transition_dogs_public_read.down.sql"), "utf8");
const postgrestBin = process.env.POSTGREST_BIN || "/tmp/postgrest";
const port = Number(process.env.POSTGREST_PORT || 30120);
const dbName = "ltd_grant_test";
const slot = "ltd_grant_proof";
const jwtSecret = randomBytes(32).toString("hex");
const authPassword = randomBytes(18).toString("hex");

const VISIBLE_NAME = "Synthetic Atlas";
const HIDDEN_NAME = "Synthetic Hidden";
const EMAIL_MARKER = "synthetic-email-marker";
const OWNER_MARKER = "synthetic-owner-marker";
const NOTES_MARKER = "synthetic-notes-marker";
const ROOM_MARKER = "synthetic-room-marker";
const FLAGS_MARKER = "synthetic-flags-marker";
const PHONE_MARKER = "synthetic-phone-marker";
const ADDRESS_MARKER = "synthetic-address-marker";
const HIDDEN_MARKER = "synthetic-hidden-email-marker";
const AFTER_MARKER = "synthetic-after-drop-marker";
const MARKERS = [
  EMAIL_MARKER,
  OWNER_MARKER,
  NOTES_MARKER,
  ROOM_MARKER,
  FLAGS_MARKER,
  PHONE_MARKER,
  ADDRESS_MARKER,
  HIDDEN_MARKER,
  AFTER_MARKER
];

function jwt(role: string) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({ role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  const signature = createHmac("sha256", jwtSecret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

function assertNoMarkers(text: string, label: string) {
  for (const marker of MARKERS) {
    assert.equal(text.includes(marker), false, `${label} leaked a synthetic contact marker`);
  }
}

async function admin() {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

function connectionString(database: string) {
  const parsed = new URL(url!);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function database() {
  const client = new Client({ connectionString: connectionString(dbName) });
  await client.connect();
  return client;
}

const SLOT_ARGS = `pg_logical_slot_peek_binary_changes($1, null, null, 'proto_version', '1', 'publication_names', 'supabase_realtime')`;

async function slotText(client: Client) {
  const { rows } = await client.query(
    `select encode(data, 'escape') as data from ${SLOT_ARGS}`,
    [slot]
  );
  return rows.map((row) => String(row.data ?? "")).join("\n");
}

async function consumeSlot(client: Client) {
  await client.query(
    `select 1 from pg_logical_slot_get_binary_changes($1, null, null, 'proto_version', '1', 'publication_names', 'supabase_realtime')`,
    [slot]
  );
}

async function expectDenied(client: Client, role: string, statement: string, label: string) {
  await client.query("begin");
  try {
    await client.query(`set local role ${role}`);
    await client.query(statement);
    assert.fail(`${label}: expected permission denial for ${role}`);
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = (error as Error).message;
    assert.equal(code, "42501", `${label}: expected 42501, got ${code}`);
    assertNoMarkers(message, `${label} error`);
  } finally {
    await client.query("rollback");
  }
}

function startPostgrest(): ChildProcess {
  const child = spawn(postgrestBin, [], {
    env: {
      ...process.env,
      PGRST_DB_URI: `postgres://authenticator:${authPassword}@127.0.0.1:5432/${dbName}`,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: jwtSecret,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(port),
      PGRST_DB_CHANNEL_ENABLED: "false",
      PGRST_LOG_LEVEL: "warn"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  return child;
}

async function waitForPostgrest() {
  const deadline = Date.now() + 10000;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok || response.status === 401) return;
      last = `status ${response.status}`;
    } catch (error) {
      last = (error as Error).message;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
  }
  throw new Error(`PostgREST did not start: ${last}`);
}

async function httpGet(path: string, role: "anon" | "authenticated" | "service_role") {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (role !== "anon") headers.Authorization = `Bearer ${jwt(role)}`;
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  const text = await response.text();
  return { status: response.status, text };
}

async function main() {
  const bootstrap = await admin();
  await bootstrap.query(`select pg_drop_replication_slot(slot_name) from pg_replication_slots where slot_name = $1`, [slot]);
  await bootstrap.query(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`,
    [dbName]
  );
  await bootstrap.query(`drop database if exists ${dbName}`);
  await bootstrap.query(`drop role if exists authenticator`);
  await bootstrap.query(`drop role if exists anon`);
  await bootstrap.query(`drop role if exists authenticated`);
  await bootstrap.query(`drop role if exists service_role`);
  await bootstrap.query(`create database ${dbName}`);
  await bootstrap.end();

  const client = await database();
  const serverVersion = (await client.query("show server_version")).rows[0].server_version as string;
  assert.match(serverVersion, /^16\./, "this proof is the local disposable cluster");

  await client.query(`create role anon nologin`);
  await client.query(`create role authenticated nologin`);
  await client.query(`create role service_role nologin bypassrls`);
  await client.query(`create role authenticator noinherit login password '${authPassword}'`);
  await client.query(`grant anon, authenticated, service_role to authenticator`);
  await client.query(`grant usage on schema public to anon, authenticated, service_role`);

  await client.query(`
    create table public.live_transition_dogs (
      id uuid primary key default gen_random_uuid(),
      gingr_reservation_id text,
      gingr_animal_id text,
      animal_name text,
      owner_name text,
      reservation_type text,
      current_status text,
      display_status text,
      room text,
      notes text,
      flags jsonb,
      status_started_at timestamptz,
      completed_at timestamptz,
      last_seen_from_gingr_at timestamptz,
      raw_payload jsonb,
      hidden boolean not null default false,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      photo_url text,
      display_until timestamptz
    )
  `);
  await client.query(`alter table public.live_transition_dogs enable row level security`);
  await client.query(`
    create policy "Public can read active transition dogs"
    on public.live_transition_dogs
    for select
    to anon, authenticated
    using (hidden = false and display_status in ('checking_in', 'checking_out'))
  `);
  await client.query(`grant all privileges on table public.live_transition_dogs to service_role`);
  await client.query(`create publication supabase_realtime`);
  await client.query(`alter publication supabase_realtime add table public.live_transition_dogs`);
  await client.query(`select pg_create_logical_replication_slot($1, 'pgoutput')`, [slot]);

  const payload = {
    entity_data: {
      email: EMAIL_MARKER,
      cell_phone: PHONE_MARKER,
      address_1: ADDRESS_MARKER
    }
  };
  await client.query(
    `insert into public.live_transition_dogs
      (gingr_animal_id, animal_name, owner_name, reservation_type, current_status, display_status,
       room, notes, flags, status_started_at, raw_payload, hidden, photo_url, display_until, updated_at)
     values
      ('synthetic-animal', $1, $2, 'Daycare', 'checked_in', 'checking_out',
       $3, $4, jsonb_build_object('care', $5::text), now(), $6::jsonb, false, 'https://example.test/synthetic.png', now() + interval '10 minutes', now()),
      ('synthetic-hidden', $7, $2, 'Boarding', 'hidden', 'checking_out',
       $3, $4, jsonb_build_object('care', $5::text), now(), $8::jsonb, true, 'https://example.test/hidden.png', now(), now())`,
    [
      VISIBLE_NAME,
      OWNER_MARKER,
      ROOM_MARKER,
      NOTES_MARKER,
      FLAGS_MARKER,
      JSON.stringify(payload),
      HIDDEN_NAME,
      JSON.stringify({ entity_data: { email: HIDDEN_MARKER } })
    ]
  );

  const published = await slotText(client);
  assert.ok(published.length > 0, "published table must emit a pgoutput change for the synthetic insert");
  assert.ok(published.includes(EMAIL_MARKER), "published pgoutput change must contain the synthetic contact marker");
  assert.ok(published.includes("live_transition_dogs"), "published pgoutput change must name the table");
  await consumeSlot(client);

  await client.query(migration);

  const stillPublished = await client.query(
    `select count(*)::int as n from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_transition_dogs'`
  );
  assert.equal(stillPublished.rows[0].n, 0, "migration must drop the table from supabase_realtime");

  const serviceRows = await client.query(
    `select animal_name, raw_payload::text as payload from public.live_transition_dogs where hidden = false`
  );
  assert.equal(serviceRows.rowCount, 1, "synthetic visible row must exist");
  assert.equal(serviceRows.rows[0].animal_name, VISIBLE_NAME);
  assert.ok(String(serviceRows.rows[0].payload).includes(EMAIL_MARKER), "service_role path must still read the stored marker");

  await expectDenied(
    client,
    "anon",
    "select * from public.live_transition_dogs",
    "anon wildcard"
  );
  await expectDenied(
    client,
    "authenticated",
    "select * from public.live_transition_dogs",
    "authenticated wildcard"
  );
  await expectDenied(
    client,
    "anon",
    "select raw_payload, owner_name, notes, room, flags, id, gingr_animal_id from public.live_transition_dogs",
    "anon explicit confidential columns"
  );
  await expectDenied(
    client,
    "authenticated",
    "select raw_payload, owner_name, notes, room, flags, id, gingr_animal_id from public.live_transition_dogs",
    "authenticated explicit confidential columns"
  );

  await client.query("begin");
  await client.query("set local role anon");
  const anonPublic = await client.query(
    `select animal_name, reservation_type, photo_url from public.live_transition_dogs`
  );
  assert.equal(anonPublic.rowCount, 1, "anon must see the visible synthetic dog, not an empty table");
  assert.equal(anonPublic.rows[0].animal_name, VISIBLE_NAME);
  assert.equal(anonPublic.rows[0].reservation_type, "Daycare");
  assertNoMarkers(JSON.stringify(anonPublic.rows), "anon public columns");
  await client.query("rollback");

  await client.query("begin");
  await client.query("set local role authenticated");
  const authPublic = await client.query(
    `select animal_name from public.live_transition_dogs`
  );
  assert.equal(authPublic.rowCount, 1, "authenticated must see the visible synthetic dog");
  assert.equal(authPublic.rows[0].animal_name, VISIBLE_NAME);
  assertNoMarkers(JSON.stringify(authPublic.rows), "authenticated public columns");
  await client.query("rollback");

  const child = startPostgrest();
  let postgrestLog = "";
  child.stderr?.on("data", (chunk) => {
    postgrestLog += String(chunk);
  });
  try {
    await waitForPostgrest();

    const spec = await httpGet("/", "anon");
    assert.equal(spec.status, 200, "PostgREST schema request failed");
    assertNoMarkers(spec.text, "PostgREST schema");

    const publicColumns = `select=${LIVE_TRANSITION_DOGS_PUBLIC_COLUMNS.join(",")}`;

    async function assertHttpRole(role: "anon" | "authenticated") {
      const star = await httpGet("/live_transition_dogs?select=*", role);
      console.log(`${role} PostgREST wildcard status ${star.status}`);
      assertNoMarkers(star.text, `${role} PostgREST wildcard`);
      assert.equal(star.text.includes(HIDDEN_NAME), false, `${role} PostgREST must hide the hidden synthetic dog`);
      const visible = await httpGet(`/live_transition_dogs?${publicColumns}`, role);
      assert.equal(visible.status, 200, `${role} PostgREST public columns failed: ${visible.status}`);
      assert.ok(visible.text.includes(VISIBLE_NAME), `${role} PostgREST must return the visible synthetic dog`);
      assert.equal(visible.text.includes(HIDDEN_NAME), false, `${role} PostgREST public columns must hide the hidden dog`);
      assertNoMarkers(visible.text, `${role} PostgREST public columns`);
      if (star.status === 200) {
        assert.ok(star.text.includes(VISIBLE_NAME), `${role} PostgREST wildcard must return the visible synthetic dog`);
      } else {
        assert.ok(star.status >= 400, `${role} PostgREST wildcard must reject columns the role cannot read`);
      }
    }

    await assertHttpRole("anon");
    await assertHttpRole("authenticated");

    const anonSecret = await httpGet(
      "/live_transition_dogs?select=raw_payload,owner_name,notes,room,flags,id,gingr_animal_id",
      "anon"
    );
    assert.ok(anonSecret.status >= 400, "anon explicit confidential select must be rejected");
    assertNoMarkers(anonSecret.text, "anon PostgREST confidential select");

    const authSecret = await httpGet(
      "/live_transition_dogs?select=raw_payload,owner_name,notes,room,flags,id,gingr_animal_id",
      "authenticated"
    );
    assert.ok(authSecret.status >= 400, "authenticated explicit confidential select must be rejected");
    assertNoMarkers(authSecret.text, "authenticated PostgREST confidential select");

    const service = await httpGet("/live_transition_dogs?select=animal_name,raw_payload", "service_role");
    assert.equal(service.status, 200, "service_role PostgREST read failed");
    assert.ok(service.text.includes(EMAIL_MARKER), "service_role PostgREST must still read the stored marker");
    assert.ok(service.text.includes(VISIBLE_NAME), "service_role PostgREST must see the synthetic dog");

    await client.query(
      `update public.live_transition_dogs
       set raw_payload = jsonb_build_object('entity_data', jsonb_build_object('email', $1::text)),
           notes = $1
       where animal_name = $2`,
      [AFTER_MARKER, VISIBLE_NAME]
    );
    await client.query(
      `insert into public.live_transition_dogs
        (animal_name, display_status, hidden, raw_payload)
       values ('Synthetic After', 'checking_out', false, jsonb_build_object('entity_data', jsonb_build_object('email', $1::text)))`,
      [AFTER_MARKER]
    );
    await client.query(`delete from public.live_transition_dogs where animal_name = $1`, [HIDDEN_NAME]);

    const after = await slotText(client);
    assert.equal(after.includes(AFTER_MARKER), false, "post-drop pgoutput must not carry the synthetic marker");
    assert.equal(after.includes("live_transition_dogs"), false, "post-drop pgoutput must not name the table");
    assert.equal(after.trim(), "", "post-drop publication must emit no changes for insert, update, or delete");

    await client.query(fallback);
    await client.query(`notify pgrst, 'reload schema'`);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 400));

    await expectDenied(client, "anon", "select animal_name from public.live_transition_dogs", "fallback anon");
    await expectDenied(
      client,
      "authenticated",
      "select raw_payload from public.live_transition_dogs",
      "fallback authenticated"
    );
    const closed = await client.query(
      `select count(*)::int as n from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_transition_dogs'`
    );
    assert.equal(closed.rows[0].n, 0, "fallback must leave the table unpublished");

    const fallbackHttp = await httpGet("/live_transition_dogs?select=*", "anon");
    assert.ok(fallbackHttp.status >= 400, "fallback must reject anon PostgREST reads");
    assertNoMarkers(fallbackHttp.text, "fallback anon PostgREST");
    const fallbackService = await httpGet("/live_transition_dogs?select=raw_payload", "service_role");
    assert.equal(fallbackService.status, 200, "fallback must leave service_role able to read");
    assert.ok(
      fallbackService.text.includes(AFTER_MARKER),
      "fallback must not delete the stored synthetic marker"
    );
  } catch (error) {
    if (postgrestLog.trim()) {
      console.error(postgrestLog.slice(-2000));
    }
    throw error;
  } finally {
    child.kill("SIGTERM");
    await client.query(`select pg_drop_replication_slot($1)`, [slot]).catch(() => undefined);
    await client.end();
  }

  console.log(
    `local grant proof passed on PostgreSQL ${serverVersion} with PostgREST; publication pgoutput included the synthetic marker before the drop and was empty after it`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
