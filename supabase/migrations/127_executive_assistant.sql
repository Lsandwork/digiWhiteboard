-- Executive GM personal assistant: durable email outbox, briefing idempotency, memory metadata, ask drafts.
-- Service role only; anon/authenticated denied.

create extension if not exists pgcrypto;

create table if not exists public.executive_assistant_outbox (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null,
  channel text not null default 'email' check (channel in ('email')),
  recipient_email text not null,
  subject text not null,
  html_body text not null,
  text_body text not null,
  kind text not null check (kind in ('event', 'briefing', 'catch_up', 'test', 'ask_copy')),
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'failed', 'suppressed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  provider_message_id text,
  source_event_type text,
  source_id text,
  qa_label text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  next_attempt_at timestamptz,
  updated_at timestamptz not null default now()
);

create unique index if not exists executive_assistant_outbox_idempotency_idx
  on public.executive_assistant_outbox (idempotency_key);

create index if not exists executive_assistant_outbox_status_next_idx
  on public.executive_assistant_outbox (status, next_attempt_at asc, created_at asc);

create table if not exists public.executive_assistant_briefing_runs (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null,
  slot text not null check (slot in ('morning', 'midday', 'evening')),
  pacific_date text not null check (pacific_date ~ '^\d{4}-\d{2}-\d{2}$'),
  catch_up boolean not null default false,
  outbox_id uuid references public.executive_assistant_outbox (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists executive_assistant_briefing_runs_idempotency_idx
  on public.executive_assistant_briefing_runs (idempotency_key);

create table if not exists public.executive_assistant_memory (
  id uuid primary key default gen_random_uuid(),
  topic_key text not null,
  label text not null,
  summary text not null,
  source_table text,
  source_id text,
  metadata jsonb not null default '{}'::jsonb,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists executive_assistant_memory_topic_idx
  on public.executive_assistant_memory (topic_key);

create table if not exists public.executive_assistant_ask_drafts (
  id uuid primary key default gen_random_uuid(),
  asked_by uuid references public.admin_users (id) on delete set null,
  prompt text not null,
  draft_subject text,
  draft_body text not null,
  created_at timestamptz not null default now()
);

create index if not exists executive_assistant_ask_drafts_created_idx
  on public.executive_assistant_ask_drafts (created_at desc);

alter table public.executive_assistant_outbox enable row level security;
alter table public.executive_assistant_briefing_runs enable row level security;
alter table public.executive_assistant_memory enable row level security;
alter table public.executive_assistant_ask_drafts enable row level security;

drop policy if exists "No public executive assistant outbox" on public.executive_assistant_outbox;
create policy "No public executive assistant outbox"
  on public.executive_assistant_outbox for all using (false) with check (false);

drop policy if exists "No public executive assistant briefing runs" on public.executive_assistant_briefing_runs;
create policy "No public executive assistant briefing runs"
  on public.executive_assistant_briefing_runs for all using (false) with check (false);

drop policy if exists "No public executive assistant memory" on public.executive_assistant_memory;
create policy "No public executive assistant memory"
  on public.executive_assistant_memory for all using (false) with check (false);

drop policy if exists "No public executive assistant ask drafts" on public.executive_assistant_ask_drafts;
create policy "No public executive assistant ask drafts"
  on public.executive_assistant_ask_drafts for all using (false) with check (false);