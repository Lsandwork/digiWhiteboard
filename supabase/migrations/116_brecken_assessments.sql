-- Brecken AI: private, additive assessment persistence. Application access is server-side
-- through the existing authenticated RuffOps API; anon/authenticated clients receive no direct access.
create table if not exists public.brecken_assessments (
  id uuid primary key default gen_random_uuid(),
  created_by_user_id uuid references public.admin_users(id) on delete set null,
  dog_external_id text,
  dog_name_snapshot text,
  concern text not null default '',
  status text not null default 'draft' check (status in ('draft','analyzed','reviewed','archived')),
  urgency_level text not null default 'unable_to_assess' check (urgency_level in ('emergency','urgent','needs_attention','monitor','unable_to_assess')),
  analysis_mode text not null default 'text' check (analysis_mode in ('text','image','video','mixed')),
  model_identifier text,
  prompt_version text not null default 'brecken-v1',
  summary text,
  limitations jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  reviewed_at timestamptz,
  reviewed_by_user_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.brecken_assessment_media (
  id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.brecken_assessments(id) on delete cascade,
  storage_path text not null unique, mime_type text not null, byte_size bigint not null check (byte_size > 0 and byte_size <= 104857600),
  original_filename text, duration_ms integer check (duration_ms is null or duration_ms >= 0), created_at timestamptz not null default now()
);
create table if not exists public.brecken_assessment_findings (
  id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.brecken_assessments(id) on delete cascade,
  kind text not null check (kind in ('observation','reported_context','possible_explanation','limitation','action','escalation')),
  content text not null, media_id uuid references public.brecken_assessment_media(id) on delete set null,
  timestamp_ms integer check (timestamp_ms is null or timestamp_ms >= 0), normalized_region jsonb,
  evidence_strength text check (evidence_strength is null or evidence_strength in ('clearly_visible','partially_visible','uncertain','not_assessable')), created_at timestamptz not null default now()
);
create table if not exists public.brecken_conversation_messages (
  id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.brecken_assessments(id) on delete cascade,
  author_type text not null check (author_type in ('staff','brecken','reviewer')), author_user_id uuid references public.admin_users(id) on delete set null,
  content text not null, created_at timestamptz not null default now()
);
create table if not exists public.brecken_assessment_reviews (
  id uuid primary key default gen_random_uuid(), assessment_id uuid not null references public.brecken_assessments(id) on delete cascade,
  reviewer_user_id uuid references public.admin_users(id) on delete set null, decision text not null check (decision in ('reviewed','follow_up','draft_body_check','draft_incident')),
  notes text, created_at timestamptz not null default now()
);
create table if not exists public.brecken_usage_events (
  id uuid primary key default gen_random_uuid(), assessment_id uuid references public.brecken_assessments(id) on delete set null,
  user_id uuid references public.admin_users(id) on delete set null, event_type text not null, provider_model text, input_bytes bigint, created_at timestamptz not null default now()
);
create index if not exists brecken_assessments_created_idx on public.brecken_assessments(created_at desc);
create index if not exists brecken_assessments_dog_idx on public.brecken_assessments(dog_external_id, created_at desc);
create index if not exists brecken_media_assessment_idx on public.brecken_assessment_media(assessment_id);
create index if not exists brecken_messages_assessment_idx on public.brecken_conversation_messages(assessment_id, created_at);
alter table public.brecken_assessments enable row level security; alter table public.brecken_assessment_media enable row level security; alter table public.brecken_assessment_findings enable row level security; alter table public.brecken_conversation_messages enable row level security; alter table public.brecken_assessment_reviews enable row level security; alter table public.brecken_usage_events enable row level security;
create policy "No public brecken assessments" on public.brecken_assessments for all using (false);
create policy "No public brecken media" on public.brecken_assessment_media for all using (false);
create policy "No public brecken findings" on public.brecken_assessment_findings for all using (false);
create policy "No public brecken messages" on public.brecken_conversation_messages for all using (false);
create policy "No public brecken reviews" on public.brecken_assessment_reviews for all using (false);
create policy "No public brecken usage" on public.brecken_usage_events for all using (false);
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values ('brecken-assessments','brecken-assessments',false,104857600,array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']) on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
