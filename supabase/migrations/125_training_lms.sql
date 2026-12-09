-- Team Engagement Training LMS — courses, verified playback, completions.
-- Service role only (RLS deny-all). Reversible: supabase/rollbacks/125_training_lms.down.sql

create extension if not exists pgcrypto;

create table if not exists public.training_lms_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (char_length(slug) between 1 and 64),
  label text not null check (char_length(trim(label)) > 0),
  sort_order integer not null default 0,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.training_lms_modules (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.training_lms_categories(id) on delete set null,
  slug text not null unique check (char_length(slug) between 1 and 96),
  title text not null check (char_length(trim(title)) > 0),
  summary text check (summary is null or char_length(summary) <= 2000),
  duration_seconds numeric(10, 2) not null default 0 check (duration_seconds >= 0),
  min_watch_ratio numeric(4, 3) not null default 0.95 check (min_watch_ratio > 0 and min_watch_ratio <= 1),
  video_storage_path text check (video_storage_path is null or char_length(video_storage_path) <= 512),
  video_mime_type text check (video_mime_type is null or char_length(video_mime_type) <= 64),
  poster_storage_path text check (poster_storage_path is null or char_length(poster_storage_path) <= 512),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  required boolean not null default true,
  sort_order integer not null default 0,
  target_roles text[] not null default '{}',
  target_departments text[] not null default '{}',
  published_at timestamptz,
  created_by_user_id uuid references public.admin_users(id) on delete set null,
  updated_by_user_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists training_lms_modules_status_idx
  on public.training_lms_modules (status, sort_order);
create index if not exists training_lms_modules_category_idx
  on public.training_lms_modules (category_id, sort_order);

create table if not exists public.training_lms_playback_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  module_id uuid not null references public.training_lms_modules(id) on delete cascade,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  max_verified_position_seconds numeric(10, 2) not null default 0 check (max_verified_position_seconds >= 0),
  last_checkpoint_at timestamptz,
  last_checkpoint_position_seconds numeric(10, 2) not null default 0,
  checkpoint_count integer not null default 0 check (checkpoint_count >= 0),
  playing_checkpoint_count integer not null default 0 check (playing_checkpoint_count >= 0),
  module_content_anchor text not null default '' check (char_length(module_content_anchor) <= 64),
  completed_at timestamptz,
  unique (admin_user_id, module_id)
);

create index if not exists training_lms_playback_sessions_user_idx
  on public.training_lms_playback_sessions (admin_user_id, updated_at desc);

create table if not exists public.training_lms_completions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  module_id uuid not null references public.training_lms_modules(id) on delete cascade,
  session_id uuid references public.training_lms_playback_sessions(id) on delete set null,
  verified_position_seconds numeric(10, 2) not null default 0,
  completed_at timestamptz not null default now(),
  unique (admin_user_id, module_id)
);

create index if not exists training_lms_completions_module_idx
  on public.training_lms_completions (module_id, completed_at desc);

create table if not exists public.training_lms_activity_events (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  module_id uuid references public.training_lms_modules(id) on delete set null,
  event_type text not null check (event_type in (
    'module_assigned', 'session_started', 'checkpoint', 'completion', 'management_update'
  )),
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists training_lms_activity_events_user_idx
  on public.training_lms_activity_events (admin_user_id, created_at desc);

insert into public.training_lms_categories (slug, label, sort_order, is_default)
values
  ('onboarding', 'Onboarding', 10, true),
  ('safety', 'Safety', 20, true),
  ('operations', 'Operations', 30, true),
  ('customer_service', 'Customer Service', 40, true),
  ('animal_care', 'Animal Care', 50, true),
  ('systems', 'Systems & Tools', 60, true),
  ('leadership', 'Leadership', 70, true),
  ('compliance', 'Compliance', 80, true)
on conflict (slug) do nothing;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'training_lms_categories',
    'training_lms_modules',
    'training_lms_playback_sessions',
    'training_lms_completions',
    'training_lms_activity_events'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists "No public access" on public.%I', v_table);
    execute format('create policy "No public access" on public.%I for all using (false) with check (false)', v_table);
    execute format('revoke all on table public.%I from public, anon, authenticated', v_table);
    execute format('grant select, insert, update, delete on table public.%I to service_role', v_table);
  end loop;
end;
$$;

notify pgrst, 'reload schema';