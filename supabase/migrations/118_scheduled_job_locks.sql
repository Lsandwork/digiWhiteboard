-- Optional execution lock for the Cloudflare cron dispatcher.
-- Not applied by this change. The dispatcher keeps working without the table
-- (per-isolate lock) and uses this table once an operator runs the migration.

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
