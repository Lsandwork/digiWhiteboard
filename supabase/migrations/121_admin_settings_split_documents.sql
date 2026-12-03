-- Split hot admin settings off the 4.3 MB default row.
--
-- Read-only measurement against production (tzkocaucqtmmnrttxira) on Dec 2, 2026:
--   admin_settings id=default is 4,366,002 bytes.
--   write_up_pdfs is one embedded base64 file: 3,606,884 bytes of that total.
--   The next keys are staff_admin_ops (~355 KB) and staff_push_notices (~101 KB).
--   No other key contains pdf_base64 / base64 file bytes.
-- pg_stat_statements (cumulative): the global-settings extract
--   (settings->default_board, settings->timezone, ...) has run ~283k times at
--   ~153 ms mean, and settings->staff_push_notices ~394k times. Postgres has to
--   detoast the whole jsonb value for every one of those calls.
--
-- This migration copies each top-level key onto its own row and copies write-up
-- file bytes into admin_write_up_documents. It does not update or delete
-- admin_settings.settings. The embedded file stays in the original row until a
-- later cleanup is approved (SQL at the bottom of this header).
--
-- Apply this file by itself. Do not use `supabase db push`: hosted history is
-- missing earlier repo files, so a push would apply more than this migration.
-- Versions 118 and 119 are not on main (119 is the open scheduled-job lock
-- migration). 120 is the live_transition_dogs six-column grant. This file does
-- not touch that table, its policies, its column grants, or supabase_realtime.
--
-- Access is stricter than migration 120. anon/authenticated receive no
-- privileges on the new tables or functions. RLS is enabled with a deny-all
-- policy. service_role keeps the same server-side access it already has on
-- admin_settings (that role bypasses RLS). The new document helpers are
-- SECURITY INVOKER, so they still need the table grant; they are not granted
-- to anon or authenticated. No storage bucket is created, so these files cannot
-- become public object URLs.
--
-- Later cleanup, only after this app build is deployed and
--   select report_id, octet_length(body_bytes)
--   from public.admin_write_up_documents
--   where copied_from_settings;
-- matches the embedded file:
--
--   update public.admin_settings
--   set settings = settings - 'write_up_pdfs',
--       updated_at = now()
--   where id = 'default'
--     and settings ? 'write_up_pdfs';
--
-- That statement is intentionally not in this file.

set lock_timeout = '3s';
set statement_timeout = '60s';

create table if not exists public.admin_setting_entries (
  setting_key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  constraint admin_setting_entries_key_len check (length(btrim(setting_key)) between 1 and 200)
);

create table if not exists public.admin_write_up_documents (
  report_id text primary key,
  filename text not null,
  content_type text not null default 'application/pdf',
  generated_at timestamptz not null default now(),
  uploaded boolean not null default false,
  hr_tracked boolean not null default true,
  body_bytes bytea not null,
  copied_from_settings boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_write_up_documents_report_len check (length(btrim(report_id)) between 1 and 200),
  constraint admin_write_up_documents_body_nonempty check (octet_length(body_bytes) > 0)
);

comment on table public.admin_setting_entries is
  'One admin_settings JSON key per row so a small config read does not detoast the default blob. Service role only.';

comment on table public.admin_write_up_documents is
  'Private write-up file bytes copied out of admin_settings.settings.write_up_pdfs. Service role only. Not a storage object.';

alter table public.admin_setting_entries enable row level security;
alter table public.admin_write_up_documents enable row level security;

drop policy if exists "No public admin_setting_entries access" on public.admin_setting_entries;
create policy "No public admin_setting_entries access"
  on public.admin_setting_entries
  for all
  using (false)
  with check (false);

drop policy if exists "No public admin_write_up_documents access" on public.admin_write_up_documents;
create policy "No public admin_write_up_documents access"
  on public.admin_write_up_documents
  for all
  using (false)
  with check (false);

revoke all on table public.admin_setting_entries from public, anon, authenticated;
revoke all on table public.admin_write_up_documents from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_setting_entries to service_role;
grant select, insert, update, delete on table public.admin_write_up_documents to service_role;

-- Primary keys are the only lookups (setting_key = $1, report_id = $1).
-- No secondary index: nothing filters these tables by another column.

create or replace function public.read_admin_setting_paths(p_paths jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $fn$
  select coalesce(jsonb_object_agg(item.alias, item.extracted), '{}'::jsonb)
  from (
    select
      path_item->>'alias' as alias,
      case
        when coalesce(jsonb_array_length(path_item->'subpath'), 0) = 0 then entry.value
        else entry.value #> (
          select coalesce(array_agg(segment.value order by segment.ordinality), array[]::text[])
          from jsonb_array_elements_text(path_item->'subpath') with ordinality as segment(value, ordinality)
        )
      end as extracted
    from jsonb_array_elements(coalesce(p_paths, '[]'::jsonb)) as path_item
    left join public.admin_setting_entries as entry
      on entry.setting_key = path_item->>'setting_key'
    where coalesce(path_item->>'alias', '') <> ''
      and coalesce(path_item->>'setting_key', '') <> ''
  ) as item
  where item.extracted is not null;
$fn$;

create or replace function public.get_admin_write_up_document(p_report_id text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $fn$
  select case
    when p_report_id is null or length(btrim(p_report_id)) = 0 then null
    else (
      select jsonb_build_object(
        'filename', filename,
        'content_type', content_type,
        'generated_at', generated_at,
        'uploaded', uploaded,
        'hr_tracked', hr_tracked,
        'pdf_base64', encode(body_bytes, 'base64')
      )
      from public.admin_write_up_documents
      where report_id = p_report_id
    )
  end;
$fn$;

create or replace function public.save_admin_write_up_document(
  p_report_id text,
  p_filename text,
  p_content_type text,
  p_generated_at timestamptz,
  p_uploaded boolean,
  p_pdf_base64 text
)
returns void
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  touched timestamptz := now();
  decoded bytea;
begin
  if p_report_id is null or length(btrim(p_report_id)) = 0 then
    raise exception 'p_report_id is required';
  end if;
  if p_pdf_base64 is null or length(btrim(p_pdf_base64)) = 0 then
    raise exception 'p_pdf_base64 is required';
  end if;

  decoded := decode(replace(replace(p_pdf_base64, E'\n', ''), E'\r', ''), 'base64');
  if decoded is null or octet_length(decoded) = 0 then
    raise exception 'p_pdf_base64 is required';
  end if;

  insert into public.admin_write_up_documents (
    report_id,
    filename,
    content_type,
    generated_at,
    uploaded,
    hr_tracked,
    body_bytes,
    copied_from_settings,
    updated_at
  ) values (
    btrim(p_report_id),
    coalesce(nullif(btrim(coalesce(p_filename, '')), ''), btrim(p_report_id) || '.pdf'),
    coalesce(nullif(btrim(coalesce(p_content_type, '')), ''), 'application/pdf'),
    coalesce(p_generated_at, touched),
    coalesce(p_uploaded, false),
    true,
    decoded,
    false,
    touched
  )
  on conflict (report_id) do update
    set filename = excluded.filename,
        content_type = excluded.content_type,
        generated_at = excluded.generated_at,
        uploaded = excluded.uploaded,
        body_bytes = excluded.body_bytes,
        copied_from_settings = false,
        updated_at = excluded.updated_at;
end;
$fn$;

-- Copy config keys. Skip write_up_pdfs so the 3.6 MB file never lands in the hot table.
insert into public.admin_setting_entries (setting_key, value, updated_at)
select entry.key, entry.value, source.updated_at
from public.admin_settings as source
cross join lateral jsonb_each(source.settings) as entry
where source.id = 'default'
  and entry.key <> 'write_up_pdfs'
on conflict (setting_key) do nothing;

insert into public.admin_setting_entries (setting_key, value, updated_at)
select
  'write_up_pdfs',
  jsonb_build_object(
    'records',
    coalesce((
      select jsonb_agg((record.elem - 'pdf_base64') order by record.ordinality)
      from jsonb_array_elements(coalesce(source.settings->'write_up_pdfs'->'records', '[]'::jsonb))
        with ordinality as record(elem, ordinality)
    ), '[]'::jsonb),
    'document_storage', 'admin_write_up_documents'
  ),
  source.updated_at
from public.admin_settings as source
where source.id = 'default'
  and source.settings ? 'write_up_pdfs'
on conflict (setting_key) do nothing;

-- Copy file bytes. Do nothing on conflict so a rerun cannot overwrite a newer upload.
insert into public.admin_write_up_documents (
  report_id,
  filename,
  content_type,
  generated_at,
  uploaded,
  hr_tracked,
  body_bytes,
  copied_from_settings,
  updated_at
)
select
  btrim(elem->>'report_id'),
  coalesce(nullif(btrim(coalesce(elem->>'filename', '')), ''), btrim(elem->>'report_id') || '.pdf'),
  coalesce(nullif(btrim(coalesce(elem->>'content_type', '')), ''), 'application/pdf'),
  case
    when coalesce(elem->>'generated_at', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
      then (elem->>'generated_at')::timestamptz
    else source.updated_at
  end,
  lower(coalesce(elem->>'uploaded', '')) in ('true', 't', '1'),
  true,
  decode(replace(replace(elem->>'pdf_base64', E'\n', ''), E'\r', ''), 'base64'),
  true,
  source.updated_at
from public.admin_settings as source
cross join lateral jsonb_array_elements(coalesce(source.settings->'write_up_pdfs'->'records', '[]'::jsonb)) as elem
where source.id = 'default'
  and coalesce(btrim(elem->>'report_id'), '') <> ''
  and coalesce(elem->>'pdf_base64', '') <> ''
on conflict (report_id) do nothing;

create or replace function public.patch_admin_settings_json(p_key text, p_value jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $fn$
declare
  touched timestamptz := now();
  stored jsonb;
  elem jsonb;
  decoded bytea;
begin
  if p_key is null or length(btrim(p_key)) = 0 then
    raise exception 'p_key is required';
  end if;

  if p_key = 'write_up_pdfs' then
    -- Keep the embedded archive in admin_settings.settings untouched.
    -- New and replacement bytes go to admin_write_up_documents only.
    for elem in
      select value
      from jsonb_array_elements(coalesce(p_value->'records', '[]'::jsonb))
    loop
      if coalesce(btrim(elem->>'report_id'), '') = '' then
        continue;
      end if;
      if coalesce(elem->>'pdf_base64', '') = '' then
        continue;
      end if;
      decoded := decode(replace(replace(elem->>'pdf_base64', E'\n', ''), E'\r', ''), 'base64');
      if decoded is null or octet_length(decoded) = 0 then
        continue;
      end if;
      insert into public.admin_write_up_documents (
        report_id,
        filename,
        content_type,
        generated_at,
        uploaded,
        hr_tracked,
        body_bytes,
        copied_from_settings,
        updated_at
      ) values (
        btrim(elem->>'report_id'),
        coalesce(nullif(btrim(coalesce(elem->>'filename', '')), ''), btrim(elem->>'report_id') || '.pdf'),
        coalesce(nullif(btrim(coalesce(elem->>'content_type', '')), ''), 'application/pdf'),
        case
          when coalesce(elem->>'generated_at', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            then (elem->>'generated_at')::timestamptz
          else touched
        end,
        lower(coalesce(elem->>'uploaded', '')) in ('true', 't', '1'),
        true,
        decoded,
        false,
        touched
      )
      on conflict (report_id) do update
        set filename = excluded.filename,
            content_type = excluded.content_type,
            generated_at = excluded.generated_at,
            uploaded = excluded.uploaded,
            body_bytes = excluded.body_bytes,
            copied_from_settings = false,
            updated_at = excluded.updated_at;
    end loop;

    stored := jsonb_build_object(
      'records',
      coalesce((
        select jsonb_agg((record.elem - 'pdf_base64') order by record.ordinality)
        from jsonb_array_elements(coalesce(p_value->'records', '[]'::jsonb))
          with ordinality as record(elem, ordinality)
      ), '[]'::jsonb),
      'document_storage', 'admin_write_up_documents'
    );
  else
    stored := p_value;
    insert into public.admin_settings (id, settings, updated_at)
    values ('default', jsonb_build_object(p_key, stored), touched)
    on conflict (id) do update
      set settings = jsonb_set(
            coalesce(public.admin_settings.settings, '{}'::jsonb),
            array[p_key],
            stored,
            true
          ),
          updated_at = touched;
  end if;

  insert into public.admin_setting_entries (setting_key, value, updated_at)
  values (p_key, stored, touched)
  on conflict (setting_key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at;

  return touched;
end;
$fn$;

create or replace function public.patch_admin_settings_json_if_revision(
  p_key text,
  p_expected_revision bigint,
  p_value jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $fn$
declare
  current_revision bigint;
  touched timestamptz := now();
  entry_found boolean := false;
  stored jsonb;
begin
  if p_key is null or length(btrim(p_key)) = 0 then
    raise exception 'p_key is required';
  end if;

  -- Lock the archive row first, without reading settings, so the CAS does not
  -- detoast the default blob when the per-key row already exists.
  perform 1
  from public.admin_settings
  where id = 'default'
  for update;

  select coalesce((value ->> '_revision')::bigint, 0)
    into current_revision
  from public.admin_setting_entries
  where setting_key = p_key
  for update;

  if found then
    entry_found := true;
  else
    select coalesce((settings -> p_key ->> '_revision')::bigint, 0)
      into current_revision
    from public.admin_settings
    where id = 'default';

    if not found then
      current_revision := 0;
      if coalesce(p_expected_revision, 0) <> 0 then
        return -1;
      end if;
      stored := case
        when p_key = 'write_up_pdfs' then jsonb_build_object(
          'records',
          coalesce((
            select jsonb_agg(elem - 'pdf_base64')
            from jsonb_array_elements(coalesce(p_value->'records', '[]'::jsonb)) as elem
          ), '[]'::jsonb),
          'document_storage', 'admin_write_up_documents'
        )
        else p_value
      end;
      if p_key is distinct from 'write_up_pdfs' then
        insert into public.admin_settings (id, settings, updated_at)
        values ('default', jsonb_build_object(p_key, stored), touched);
      end if;
      insert into public.admin_setting_entries (setting_key, value, updated_at)
      values (p_key, stored, touched)
      on conflict (setting_key) do update
        set value = excluded.value,
            updated_at = excluded.updated_at;
      return coalesce((stored ->> '_revision')::bigint, 0);
    end if;
  end if;

  if current_revision <> coalesce(p_expected_revision, 0) then
    return -1;
  end if;

  stored := case
    when p_key = 'write_up_pdfs' then jsonb_build_object(
      'records',
      coalesce((
        select jsonb_agg(elem - 'pdf_base64')
        from jsonb_array_elements(coalesce(p_value->'records', '[]'::jsonb)) as elem
      ), '[]'::jsonb),
      'document_storage', 'admin_write_up_documents'
    )
    else p_value
  end;

  if p_key is distinct from 'write_up_pdfs' then
    update public.admin_settings
    set settings = jsonb_set(coalesce(settings, '{}'::jsonb), array[p_key], stored, true),
        updated_at = touched
    where id = 'default';
  end if;

  if entry_found then
    update public.admin_setting_entries
    set value = stored,
        updated_at = touched
    where setting_key = p_key;
  else
    insert into public.admin_setting_entries (setting_key, value, updated_at)
    values (p_key, stored, touched)
    on conflict (setting_key) do update
      set value = excluded.value,
          updated_at = excluded.updated_at;
  end if;

  return coalesce((stored ->> '_revision')::bigint, current_revision + 1);
end;
$fn$;

revoke all on function public.read_admin_setting_paths(jsonb) from public, anon, authenticated;
revoke all on function public.get_admin_write_up_document(text) from public, anon, authenticated;
revoke all on function public.save_admin_write_up_document(text, text, text, timestamptz, boolean, text) from public, anon, authenticated;
revoke all on function public.patch_admin_settings_json(text, jsonb) from public, anon, authenticated;
revoke all on function public.patch_admin_settings_json_if_revision(text, bigint, jsonb) from public, anon, authenticated;

grant execute on function public.read_admin_setting_paths(jsonb) to service_role;
grant execute on function public.get_admin_write_up_document(text) to service_role;
grant execute on function public.save_admin_write_up_document(text, text, text, timestamptz, boolean, text) to service_role;
grant execute on function public.patch_admin_settings_json(text, jsonb) to service_role;
grant execute on function public.patch_admin_settings_json_if_revision(text, bigint, jsonb) to service_role;

notify pgrst, 'reload schema';

reset lock_timeout;
reset statement_timeout;
