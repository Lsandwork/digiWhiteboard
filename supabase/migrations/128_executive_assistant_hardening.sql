-- Executive assistant: delivery status lifecycle, outbox leases, atomic claim RPC.

alter table public.executive_assistant_outbox
  add column if not exists claim_token text,
  add column if not exists claim_expires_at timestamptz,
  add column if not exists provider_accepted_at timestamptz,
  add column if not exists delivered_at timestamptz;

alter table public.executive_assistant_outbox drop constraint if exists executive_assistant_outbox_status_check;

alter table public.executive_assistant_outbox
  add constraint executive_assistant_outbox_status_check
  check (status in (
    'queued',
    'processing',
    'provider_accepted',
    'delivered',
    'failed',
    'bounced',
    'suppressed',
    'dead_letter',
  -- legacy values during rollout
    'pending',
    'sending',
    'sent'
  ));

update public.executive_assistant_outbox set status = 'queued' where status = 'pending';
update public.executive_assistant_outbox set status = 'processing' where status = 'sending';
update public.executive_assistant_outbox set status = 'provider_accepted' where status = 'sent' and delivered_at is null;

create index if not exists executive_assistant_outbox_claim_idx
  on public.executive_assistant_outbox (status, claim_expires_at, next_attempt_at);

create or replace function public.claim_executive_outbox_batch(
  p_limit integer default 8,
  p_lease_seconds integer default 120,
  p_worker_id text default 'worker'
) returns setof public.executive_assistant_outbox
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_lease_until timestamptz := v_now + make_interval(secs => greatest(p_lease_seconds, 30));
begin
  return query
  with candidates as (
    select o.id
    from public.executive_assistant_outbox o
    where (
      o.status in ('queued', 'failed')
      and (o.next_attempt_at is null or o.next_attempt_at <= v_now)
    ) or (
      o.status = 'processing'
      and o.claim_expires_at is not null
      and o.claim_expires_at < v_now
    )
    order by o.created_at asc
    limit greatest(p_limit, 1)
    for update skip locked
  )
  update public.executive_assistant_outbox o
  set
    status = 'processing',
    claim_token = coalesce(p_worker_id, 'worker') || ':' || gen_random_uuid()::text,
    claim_expires_at = v_lease_until,
    updated_at = v_now
  from candidates c
  where o.id = c.id
  returning o.*;
end;
$$;

revoke all on function public.claim_executive_outbox_batch(integer, integer, text) from public, anon, authenticated;
grant execute on function public.claim_executive_outbox_batch(integer, integer, text) to service_role;