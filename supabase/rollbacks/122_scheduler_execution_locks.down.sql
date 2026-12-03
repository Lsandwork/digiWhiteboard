-- Reverses 122_scheduler_execution_locks.sql.
-- Drops the guard, the lock table, and the cutoff row. Does not update
-- ruffly_job_queue and does not grant anon or authenticated any privilege.

set lock_timeout = '3s';
set statement_timeout = '15s';

drop trigger if exists scheduler_guard_ruffly_job_transition on public.ruffly_job_queue;
drop function if exists public.scheduler_guard_ruffly_job_transition();
drop function if exists public.finish_scheduler_execution(text, text, text);
drop function if exists public.claim_scheduler_execution(text, text, text, timestamptz);
drop table if exists public.scheduler_execution_locks;
drop table if exists public.scheduler_activation;
