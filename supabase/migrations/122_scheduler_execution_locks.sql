-- Scheduler execution locks and the Ruffly historical-job guard.
-- Not applied by this commit. This file is 122. Apply order, each file alone
-- in the SQL editor, never `db push`: 120 on main, then
-- 121_admin_settings_split_documents.sql from oakley/database-performance,
-- then this file. Versions 118 and 119 stay unused on main for other open
-- work. This file does not depend on 118, 119, 120, or 121, and it does not
-- alter live_transition_dogs or migration 120.
--
-- Nothing here updates an existing ruffly_job_queue row. The trigger only
-- refuses later transitions. Stuck `running` rows stay `running`.

set lock_timeout = '3s';
set statement_timeout = '15s';

do $$
begin
  if to_regclass('public.ruffly_job_queue') is null then
    raise exception 'ruffly_job_queue is missing';
  end if;
end $$;

create table if not exists public.scheduler_activation (
  id text primary key,
  customer_jobs_eligible_after timestamptz,
  updated_at timestamptz not null default now(),
  constraint scheduler_activation_singleton check (id = 'default'),
  constraint scheduler_activation_cutoff_floor check (
    customer_jobs_eligible_after is null
    or customer_jobs_eligible_after >= timestamptz '2026-12-03 00:00:00+00'
  )
);

insert into public.scheduler_activation (id, customer_jobs_eligible_after)
values ('default', null)
on conflict (id) do nothing;

comment on table public.scheduler_activation is
  'Customer-job eligibility cutoff. NULL, or any value before 2026-12-03, means no queued customer job is eligible.';

create table if not exists public.scheduler_execution_locks (
  idempotency_key text primary key,
  job_id text not null,
  slot_key text not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  locked_at timestamptz not null default now(),
  finished_at timestamptz,
  deadline_at timestamptz not null,
  last_error text,
  constraint scheduler_execution_locks_job_slot unique (job_id, slot_key),
  constraint scheduler_execution_locks_error_len check (last_error is null or char_length(last_error) <= 200)
);

create unique index if not exists scheduler_execution_locks_one_running
  on public.scheduler_execution_locks (job_id)
  where status = 'running' and finished_at is null;

comment on table public.scheduler_execution_locks is
  'One scheduler run per idempotency key. A live row blocks another run of the same job. Expired rows are marked failed and are not requeued.';

alter table public.scheduler_activation enable row level security;
alter table public.scheduler_activation force row level security;
alter table public.scheduler_execution_locks enable row level security;
alter table public.scheduler_execution_locks force row level security;

revoke all on table public.scheduler_activation from public, anon, authenticated;
revoke all on table public.scheduler_execution_locks from public, anon, authenticated;
grant select, update on table public.scheduler_activation to service_role;
grant select, insert, update on table public.scheduler_execution_locks to service_role;

create or replace function public.claim_scheduler_execution(
  p_idempotency_key text,
  p_job_id text,
  p_slot_key text,
  p_deadline_at timestamptz
) returns boolean
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 3 or length(p_idempotency_key) > 200 then
    return false;
  end if;
  if p_job_id is null or length(p_job_id) < 1 or length(p_job_id) > 80 then
    return false;
  end if;
  if p_slot_key is null or length(p_slot_key) < 16 or length(p_slot_key) > 16 then
    return false;
  end if;
  if p_deadline_at is null then
    return false;
  end if;

  -- Own lock table only. Does not read or write ruffly_job_queue.
  update public.scheduler_execution_locks
  set status = 'failed',
      finished_at = now(),
      last_error = 'deadline_exceeded'
  where job_id = p_job_id
    and status = 'running'
    and finished_at is null
    and deadline_at <= now();

  if exists (
    select 1
    from public.scheduler_execution_locks
    where job_id = p_job_id
      and status = 'running'
      and finished_at is null
      and deadline_at > now()
  ) then
    return false;
  end if;

  if exists (
    select 1
    from public.scheduler_execution_locks
    where idempotency_key = p_idempotency_key
  ) then
    return false;
  end if;

  insert into public.scheduler_execution_locks (
    idempotency_key, job_id, slot_key, status, deadline_at
  ) values (
    p_idempotency_key, p_job_id, p_slot_key, 'running', p_deadline_at
  );
  return true;
exception
  when unique_violation then
    return false;
end;
$$;

create or replace function public.finish_scheduler_execution(
  p_idempotency_key text,
  p_status text,
  p_detail text
) returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated text;
begin
  if p_status not in ('completed', 'failed') then
    return false;
  end if;
  update public.scheduler_execution_locks
  set status = p_status,
      finished_at = now(),
      last_error = case
        when p_status = 'failed' then nullif(left(coalesce(p_detail, ''), 200), '')
        else null
      end
  where idempotency_key = p_idempotency_key
    and status = 'running'
    and finished_at is null
  returning idempotency_key into updated;
  return updated is not null;
end;
$$;

create or replace function public.scheduler_guard_ruffly_job_transition()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  cutoff timestamptz;
  floor_at constant timestamptz := timestamptz '2026-12-03 00:00:00+00';
  created_at timestamptz;
  eligible boolean;
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'running' then
      return new;
    end if;
    select customer_jobs_eligible_after into cutoff
    from public.scheduler_activation
    where id = 'default';
    eligible := cutoff is not null and cutoff >= floor_at and new.created_at >= cutoff;
    if not eligible then
      raise exception 'scheduler_job_not_eligible' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status is not distinct from new.status then
    return new;
  end if;
  -- A running row is never put back to pending. Cancel, complete, and dead stay allowed.
  if old.status = 'running' and new.status = 'pending' then
    return null;
  end if;
  if old.status = 'running' and new.status in ('completed', 'cancelled', 'dead') then
    return new;
  end if;
  if not (
    (new.status = 'running' and old.status in ('pending', 'failed'))
    or (old.status = 'running' and new.status = 'failed')
  ) then
    return new;
  end if;

  select customer_jobs_eligible_after into cutoff
  from public.scheduler_activation
  where id = 'default';
  created_at := old.created_at;
  eligible := cutoff is not null and cutoff >= floor_at and created_at >= cutoff;
  if not eligible then
    -- Skip the update. The historical row is left unchanged.
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists scheduler_guard_ruffly_job_transition on public.ruffly_job_queue;
create trigger scheduler_guard_ruffly_job_transition
  before insert or update on public.ruffly_job_queue
  for each row
  execute function public.scheduler_guard_ruffly_job_transition();

revoke all on function public.claim_scheduler_execution(text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.finish_scheduler_execution(text, text, text) from public, anon, authenticated;
revoke all on function public.scheduler_guard_ruffly_job_transition() from public, anon, authenticated;
grant execute on function public.claim_scheduler_execution(text, text, text, timestamptz) to service_role;
grant execute on function public.finish_scheduler_execution(text, text, text) to service_role;
grant execute on function public.scheduler_guard_ruffly_job_transition() to service_role;
