-- P0 containment for public.live_transition_dogs. Not applied by this commit.
--
-- Verified read-only against production on December 2, 2026, before writing this
-- file. No customer values are selected here.
--
--   * Postgres 17. RLS is on and not forced. Replica identity is default (primary
--     key id). One SELECT policy, "Public can read active transition dogs", for
--     anon and authenticated: hidden = false and display_status in
--     (checking_in, checking_out). That policy is unchanged.
--   * anon and authenticated hold table-level ALL (select, insert, update,
--     delete, truncate, references, trigger). service_role and the owner
--     postgres hold the same. PUBLIC has no grant. This migration touches only
--     anon and authenticated.
--   * supabase_realtime is not FOR ALL TABLES. live_transition_dogs is its only
--     publication membership, with an explicit column list of every current
--     column, including raw_payload, owner_name, notes, room, and flags.
--   * Production realtime.apply_rls builds the client record from columns where
--     has_column_privilege(..., 'SELECT') is true, and its row check is
--     SELECT 1 WHERE the primary key matches. A column grant is therefore what
--     that function filters. This migration does not treat that as enough on
--     its own, and it does not assume every Realtime path uses that function.
--
-- A publication column list is not used. PostgreSQL documents that a column
-- list is not a security boundary: a replication subscriber can still obtain
-- unpublished columns. This publication is already subscribed. Changing the
-- column list of a published table is the case PostgreSQL warns can error the
-- subscriber until the subscription is recreated, which would put every other
-- realtime table at risk. Views cannot be added to a publication, so a
-- sanitized view would not stop WAL for the base table.
--
-- Containment: revoke anon and authenticated down to the columns the public
-- lobby card and the staff DogStatusCard actually paint, and remove the base
-- table from supabase_realtime. Painted: animal_name, photo_url,
-- reservation_type (lobby breed fallback), status_started_at, display_until,
-- updated_at. Not painted, so not granted: id, gingr_reservation_id,
-- gingr_animal_id (the avatar uses it to build a photo URL; the Worker still
-- has it through service_role), current_status, display_status, completed_at,
-- hidden, and every confidential column.
-- The HTTP boards use service_role, so this grant does not change that feed.
-- service_role writes are unchanged. Stored raw_payload is not rewritten.
-- No other table is revoked. Sign-up is not changed.
--
-- Versions 118 and 119 are left unused here so they stay available for the
-- scheduled-job lock migration and the intelligence migration. This file does
-- not depend on either of them. Hosted schema_migrations has no version 120.
-- Apply this file by itself. Do not use db push: hosted history is missing
-- many earlier repo files, so a push would apply more than this migration.
--
-- Secure fallback: supabase/rollbacks/120_live_transition_dogs_public_read.down.sql
-- That fallback keeps confidential columns revoked and leaves the table out
-- of the publication. It does not restore anon access to raw_payload.

set lock_timeout = '3s';
set statement_timeout = '15s';

do $$
declare
  required text[] := array[
    'id',
    'gingr_reservation_id',
    'gingr_animal_id',
    'animal_name',
    'photo_url',
    'reservation_type',
    'current_status',
    'display_status',
    'status_started_at',
    'completed_at',
    'display_until',
    'hidden',
    'updated_at',
    'raw_payload',
    'owner_name',
    'room',
    'notes',
    'flags',
    'last_seen_from_gingr_at',
    'created_at'
  ];
  missing text;
begin
  select string_agg(col, ', ' order by col)
    into missing
  from unnest(required) as col
  where not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'live_transition_dogs'
      and column_name = col
  );

  if missing is not null then
    raise exception 'live_transition_dogs is missing columns: %', missing;
  end if;

  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'publication supabase_realtime is missing';
  end if;

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and puballtables) then
    raise exception 'supabase_realtime is FOR ALL TABLES; refusing to edit it';
  end if;
end $$;

revoke all privileges on table public.live_transition_dogs from anon, authenticated;
revoke all privileges on table public.live_transition_dogs from public;

revoke select (
  id,
  gingr_reservation_id,
  gingr_animal_id,
  current_status,
  display_status,
  completed_at,
  hidden,
  owner_name,
  room,
  notes,
  flags,
  last_seen_from_gingr_at,
  raw_payload,
  created_at
) on table public.live_transition_dogs from anon, authenticated, public;

grant select (
  animal_name,
  photo_url,
  reservation_type,
  status_started_at,
  display_until,
  updated_at
) on table public.live_transition_dogs to anon, authenticated;

do $$
begin
  if exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'live_transition_dogs'
  ) then
    alter publication supabase_realtime drop table public.live_transition_dogs;
  end if;
end $$;
