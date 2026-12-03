-- Unrun. Do not apply this file with the PR that adds it.
-- Apply order, each file alone in the SQL editor, never `supabase db push`:
-- 121, then 122, then this file (123). Hosted history is missing earlier
-- repo files, so a push would apply more than these three.
--
-- Versions 118 and 119 stay unused for other work. This file does not
-- depend on them. It also does not depend on 121 or 122.
--
-- A one-row counter that tells displays to refetch. The row has no dog name,
-- owner, photo, note, room, or Gingr id. live_transition_dogs stays out of
-- supabase_realtime (migration 120). This file does not add it back.
--
-- The trigger bumps the counter when a transition's status columns change,
-- then broadcasts four fields: scope, revision, reason, at. A failed
-- broadcast does not roll back the dog write.
--
-- anon and authenticated receive no privileges. Displays do not read this
-- table. They refetch the existing allowlisted HTTP routes.

set lock_timeout = '3s';
set statement_timeout = '15s';

create table if not exists public.whiteboard_sync_signal (
  scope text primary key,
  revision bigint not null default 0,
  reason text not null default 'occupancy',
  changed_at timestamptz not null default clock_timestamp(),
  constraint whiteboard_sync_signal_scope_check check (scope = 'dogs'),
  constraint whiteboard_sync_signal_reason_check check (
    reason in (
      'check_in',
      'check_out',
      'dog_rotation',
      'instructional_check_in',
      'occupancy'
    )
  )
);

insert into public.whiteboard_sync_signal (scope, revision, reason, changed_at)
values ('dogs', 0, 'occupancy', clock_timestamp())
on conflict (scope) do nothing;

alter table public.whiteboard_sync_signal enable row level security;

revoke all privileges on table public.whiteboard_sync_signal from public, anon, authenticated;
grant all privileges on table public.whiteboard_sync_signal to service_role;

create or replace function public.whiteboard_sync_signal_bump(p_reason text)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  next_revision bigint;
  safe_reason text;
begin
  safe_reason := case p_reason
    when 'check_in' then 'check_in'
    when 'check_out' then 'check_out'
    when 'dog_rotation' then 'dog_rotation'
    when 'instructional_check_in' then 'instructional_check_in'
    when 'occupancy' then 'occupancy'
    else 'occupancy'
  end;

  insert into public.whiteboard_sync_signal as signal (scope, revision, reason, changed_at)
  values ('dogs', 1, safe_reason, clock_timestamp())
  on conflict (scope) do update
    set revision = signal.revision + 1,
        reason = excluded.reason,
        changed_at = excluded.changed_at
  returning revision into next_revision;

  begin
    perform realtime.send(
      jsonb_build_object(
        'scope', 'dogs',
        'revision', next_revision,
        'reason', safe_reason,
        'at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ),
      'refetch',
      'ruffops-whiteboard-sync',
      false
    );
  exception
    when others then
      null;
  end;

  return next_revision;
end;
$$;

revoke all on function public.whiteboard_sync_signal_bump(text) from public, anon, authenticated;
grant execute on function public.whiteboard_sync_signal_bump(text) to service_role;

create or replace function public.whiteboard_sync_signal_from_transition()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  next_reason text;
begin
  if tg_op = 'UPDATE'
     and new.display_status is not distinct from old.display_status
     and new.hidden is not distinct from old.hidden
     and new.current_status is not distinct from old.current_status
     and new.status_started_at is not distinct from old.status_started_at
     and new.display_until is not distinct from old.display_until
     and new.completed_at is not distinct from old.completed_at
  then
    return new;
  end if;

  if tg_op = 'DELETE' then
    next_reason := 'occupancy';
  elsif new.display_status = 'checking_out' then
    next_reason := 'check_out';
  elsif new.display_status = 'checking_in' then
    next_reason := 'check_in';
  else
    next_reason := 'occupancy';
  end if;

  perform public.whiteboard_sync_signal_bump(next_reason);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.whiteboard_sync_signal_from_transition() from public, anon, authenticated;
grant execute on function public.whiteboard_sync_signal_from_transition() to service_role;

drop trigger if exists whiteboard_sync_signal_from_transition on public.live_transition_dogs;
create trigger whiteboard_sync_signal_from_transition
after insert or update or delete on public.live_transition_dogs
for each row
execute function public.whiteboard_sync_signal_from_transition();
