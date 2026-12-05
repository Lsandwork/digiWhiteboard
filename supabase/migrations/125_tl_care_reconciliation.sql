-- Apply independently after reviewing the production migration history.
-- The existing isolated admin_settings snapshot remains available for rollback.
set lock_timeout = '3s';
set statement_timeout = '15s';

create table if not exists public.tl_care_sync (
  id boolean primary key default true check (id),
  started_at timestamptz,
  last_scheduled_slot timestamptz,
  lease_expires_at timestamptz,
  snapshot jsonb
);

create table if not exists public.tl_care_snapshot_history (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null
);

alter table public.tl_care_sync enable row level security;
alter table public.tl_care_snapshot_history enable row level security;
revoke all on public.tl_care_sync, public.tl_care_snapshot_history from public, anon, authenticated;
grant select, insert, update on public.tl_care_sync to service_role;
grant select, insert on public.tl_care_snapshot_history to service_role;

insert into public.tl_care_sync (snapshot)
select settings from public.admin_settings where id = 'tl_digi_board_snapshot'
on conflict (id) do nothing;

create or replace function public.claim_tl_care_sync(p_slot timestamptz)
returns timestamptz
language sql
security invoker
set search_path = public
as $$
  insert into public.tl_care_sync as sync (started_at, lease_expires_at, last_scheduled_slot)
  values (statement_timestamp(), statement_timestamp() + interval '55 seconds', p_slot)
  on conflict (id) do update
  set started_at = excluded.started_at, lease_expires_at = excluded.lease_expires_at,
      last_scheduled_slot = coalesce(excluded.last_scheduled_slot, sync.last_scheduled_slot)
  where (sync.lease_expires_at is null or sync.lease_expires_at <= statement_timestamp())
    and (sync.started_at is null or sync.started_at <= statement_timestamp() - interval '30 seconds')
    and (p_slot is null or sync.last_scheduled_slot is null or sync.last_scheduled_slot < p_slot)
    and coalesce((sync.snapshot#>>'{meta,retryNotBefore}')::timestamptz, '-infinity') <= statement_timestamp()
  returning started_at;
$$;

create or replace function public.publish_tl_care_sync(p_started_at timestamptz, p_snapshot jsonb)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  old_snapshot jsonb;
  expires_at timestamptz;
begin
  select snapshot, lease_expires_at into old_snapshot, expires_at
  from public.tl_care_sync
  where id and started_at = p_started_at
  for update;
  if not found or expires_at is null or expires_at <= clock_timestamp() then
    return false;
  end if;

  if old_snapshot is not null and (
    old_snapshot->'medications' is distinct from p_snapshot->'medications'
    or old_snapshot->'additionalServices' is distinct from p_snapshot->'additionalServices'
    or old_snapshot->'servicesSummary' is distinct from p_snapshot->'servicesSummary'
    or old_snapshot#>'{feeding,rows}' is distinct from p_snapshot#>'{feeding,rows}'
  ) then
    insert into public.tl_care_snapshot_history (snapshot) values (old_snapshot);
  end if;

  update public.tl_care_sync set snapshot = p_snapshot, lease_expires_at = null where id;

  -- Invalidation only. Care data remains behind the staff session check.
  begin
    perform realtime.send('{}'::jsonb, 'refetch', 'ruffops-tl-care-sync', false);
  exception when others then
    raise warning 'Team Lead care invalidation failed (SQLSTATE %)', sqlstate;
  end;
  return true;
end;
$$;

revoke all on function public.claim_tl_care_sync(timestamptz), public.publish_tl_care_sync(timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.claim_tl_care_sync(timestamptz), public.publish_tl_care_sync(timestamptz, jsonb)
  to service_role;

create or replace function public.tl_care_history_page(p_exceptions boolean, p_offset integer, p_kind text default 'medication')
returns table (record jsonb)
language sql
stable
security invoker
set search_path = public
as $$
  with source as (
    select id, snapshot from public.tl_care_snapshot_history
    union all
    select 9223372036854775807 as id, snapshot from public.tl_care_sync where id
  ),
  occurrences as (
    select source.id, med,
      jsonb_build_array(
        coalesce(med->>'gingrAnimalId', med->>'animalId'),
        coalesce(med->>'gingrReservationId', med->>'reservationId'),
        coalesce(med->>'gingrMedicationId', med->>'scheduleId'),
        med->>'serviceDate', med->>'scheduleKind'
      ) as occurrence
    from source
    cross join lateral jsonb_array_elements(coalesce(
      case p_kind when 'feeding' then source.snapshot#>'{feeding,rows}'
        when 'medication' then source.snapshot->'medications' end,
      '[]'::jsonb
    )) med
  ),
  latest as (
    select distinct on (occurrence) id, med, occurrence
    from occurrences
    order by occurrence, id desc
  )
  select med from latest
  where (
    id <> 9223372036854775807 or med->>'serviceDate' < (now() at time zone 'America/Los_Angeles')::date::text
  )
  and ((coalesce(med->>'administrationStatus', med->>'outcome', '')
    not in ('administered', 'owner_administered', 'n_a', 'completed', 'not_required')) = p_exceptions)
  and coalesce(med->>'gingrScheduleLabel', '') <> 'NOTES'
  order by med->>'serviceDate' desc, occurrence
  offset greatest(0, p_offset) limit 50;
$$;

revoke all on function public.tl_care_history_page(boolean, integer, text) from public, anon, authenticated;
grant execute on function public.tl_care_history_page(boolean, integer, text) to service_role;
