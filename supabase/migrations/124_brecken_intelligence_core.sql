-- Brecken Adaptive Canine Intelligence core (additive).
-- Server-side only: deny-all RLS for anon/authenticated clients.
-- Knowledge proposals are never auto-adopted into clinical prompts.

create table if not exists public.brecken_canine_memory (
  id uuid primary key default gen_random_uuid(),
  gingr_animal_id text not null,
  org_scope text not null default 'ruffops',
  entry_kind text not null check (entry_kind in ('observation_summary','assessment_ref','incremental_summary','staff_note')),
  content text not null check (char_length(content) between 1 and 4000),
  provenance jsonb not null default '{}'::jsonb,
  assessment_id uuid references public.brecken_assessments(id) on delete set null,
  created_by_user_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists brecken_canine_memory_animal_idx
  on public.brecken_canine_memory (gingr_animal_id, org_scope, created_at desc);
create index if not exists brecken_canine_memory_assessment_idx
  on public.brecken_canine_memory (assessment_id);

create table if not exists public.brecken_knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  version integer not null check (version >= 1),
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 20000),
  status text not null default 'proposed'
    check (status in ('proposed','approved','rejected','retired')),
  proposed_by text not null default 'staff'
    check (proposed_by in ('staff','brecken_grok','system')),
  evidence jsonb not null default '[]'::jsonb,
  reviewed_by_user_id uuid references public.admin_users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (slug, version)
);

create index if not exists brecken_knowledge_status_idx
  on public.brecken_knowledge_versions (status, slug, version desc);

create table if not exists public.brecken_feedback_events (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.brecken_assessments(id) on delete cascade,
  user_id uuid references public.admin_users(id) on delete set null,
  feedback_kind text not null
    check (feedback_kind in ('helpful','inaccurate','missed_emergency','clinical_concern','other')),
  notes text check (notes is null or char_length(notes) <= 2000),
  verified boolean not null default false,
  verified_by_user_id uuid references public.admin_users(id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists brecken_feedback_assessment_idx
  on public.brecken_feedback_events (assessment_id, created_at desc);

alter table public.brecken_assessments
  add column if not exists route_tier text
    check (route_tier is null or route_tier in ('lite','standard','multimodal','advanced')),
  add column if not exists orchestration jsonb not null default '{}'::jsonb;

alter table public.brecken_canine_memory enable row level security;
alter table public.brecken_knowledge_versions enable row level security;
alter table public.brecken_feedback_events enable row level security;

create policy "No public brecken canine memory" on public.brecken_canine_memory for all using (false);
create policy "No public brecken knowledge" on public.brecken_knowledge_versions for all using (false);
create policy "No public brecken feedback" on public.brecken_feedback_events for all using (false);
