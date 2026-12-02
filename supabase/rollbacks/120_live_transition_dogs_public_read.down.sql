-- Secure fallback for 120_live_transition_dogs_public_read.sql.
--
-- Use this if the public board degrades after 120 and the HTTP feed cannot
-- carry it. It does not restore the previous exposure.
--
-- What it does:
--   * Revokes every privilege on live_transition_dogs from anon, authenticated,
--     and PUBLIC, including column grants.
--   * Leaves the table out of supabase_realtime. It does not add the table
--     back, and it does not publish raw_payload, owner_name, notes, room, or
--     flags.
--   * Does not grant anything to anon or authenticated.
--   * Does not touch service_role, other tables, stored rows, or sign-up.
--
-- Operational impact while this fallback is in effect:
--   * Direct anon and authenticated reads of live_transition_dogs stop,
--     including the columns the cards paint.
--   * Realtime toasts stop for this table because it stays unpublished.
--   * The browser falls back to the full-sync poll (20s while the channel is
--     not subscribed; the fast checkout poll continues).
--   * The Worker HTTP boards keep working. They read through service_role and
--     already project a public dog.
--
-- Never replace this file with a grant of confidential columns or with
-- ALTER PUBLICATION ... ADD TABLE. That would reopen the exposure.

set lock_timeout = '3s';
set statement_timeout = '15s';

revoke all privileges on table public.live_transition_dogs from anon, authenticated;
revoke all privileges on table public.live_transition_dogs from public;

revoke select (
  id,
  gingr_reservation_id,
  gingr_animal_id,
  animal_name,
  photo_url,
  reservation_type,
  current_status,
  display_status,
  status_started_at,
  completed_at,
  display_until,
  hidden,
  updated_at,
  owner_name,
  room,
  notes,
  flags,
  last_seen_from_gingr_at,
  raw_payload,
  created_at
) on table public.live_transition_dogs from anon, authenticated, public;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and puballtables) then
    raise exception 'supabase_realtime is FOR ALL TABLES; refusing to edit it';
  end if;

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
