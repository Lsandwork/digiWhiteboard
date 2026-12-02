-- Optional execution lock for the Cloudflare cron dispatcher.
-- Numbered 119 because 118_ruffops_intelligence.sql belongs to another change.
-- Not applied by this change. If the insert fails, including when this table
-- is absent, the dispatcher skips the job. It does not run from memory.

create table if not exists public.scheduled_job_locks (
  job_id text not null,
  slot_key text not null,
  locked_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  detail text,
  primary key (job_id, slot_key)
);

alter table public.scheduled_job_locks enable row level security;

drop policy if exists "No public scheduled job locks" on public.scheduled_job_locks;
create policy "No public scheduled job locks"
  on public.scheduled_job_locks
  for all
  using (false);
