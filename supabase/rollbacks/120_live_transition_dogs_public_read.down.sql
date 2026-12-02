-- Rollback for 120_live_transition_dogs_public_read.sql.
-- WARNING: this restores anon and authenticated table-level write and read
-- grants, and puts live_transition_dogs back on supabase_realtime with every
-- column, including raw_payload. That re-opens the exposure. Use it only to
-- recover a board outage proven to be caused by 120, then re-apply a
-- corrected containment.
--
-- Does not restore rows, does not touch service_role, and does not grant to
-- PUBLIC. The publication column list matches production as verified on
-- December 2, 2026 (an explicit list of every column, not the default of
-- "all columns").

set lock_timeout = '3s';
set statement_timeout = '15s';

grant select, insert, update, delete, truncate, references, trigger
  on table public.live_transition_dogs
  to anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'publication supabase_realtime is missing';
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'live_transition_dogs'
  ) then
    alter publication supabase_realtime add table public.live_transition_dogs (
      id,
      gingr_reservation_id,
      gingr_animal_id,
      animal_name,
      owner_name,
      reservation_type,
      current_status,
      display_status,
      room,
      notes,
      flags,
      status_started_at,
      completed_at,
      last_seen_from_gingr_at,
      raw_payload,
      hidden,
      created_at,
      updated_at,
      photo_url,
      display_until
    );
  end if;
end $$;
