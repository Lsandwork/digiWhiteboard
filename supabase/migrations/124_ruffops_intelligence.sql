-- RuffOps Intelligence — additive multi-agent operational intelligence persistence.
-- Service-role only via RLS deny-all. Application access is through authenticated admin APIs.
-- Do not apply to production without explicit owner approval.
--
-- Ordering note (verified against main):
--   120_live_transition_dogs_public_read.sql
--   121_admin_settings_split_documents.sql
--   122_scheduler_execution_locks.sql
--   123_whiteboard_sync_signal.sql
--   124_ruffops_intelligence.sql  ← this file (no table/name overlap with 120–123)
-- Apply ONLY this reviewed migration to isolated staging after 120–123 are present.
-- Do not bulk-push historical migrations or rename already-applied production migrations.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Agent registry (seeded configuration; mutable by authorized admins)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_agents (
  id text primary key,
  display_name text not null,
  department text not null,
  responsibility text not null,
  system_instructions text not null,
  approved_tools jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  execution_frequency_minutes integer not null default 15
    check (execution_frequency_minutes >= 1 and execution_frequency_minutes <= 10080),
  max_concurrent_runs integer not null default 1
    check (max_concurrent_runs >= 1 and max_concurrent_runs <= 8),
  notification_threshold text not null default 'high'
    check (notification_threshold in ('critical', 'high', 'attention', 'informational')),
  quiet_hours_start_local time,
  quiet_hours_end_local time,
  requires_human_approval_for_level3 boolean not null default true,
  visual_identity jsonb not null default '{}'::jsonb,
  health_status text not null default 'unknown'
    check (health_status in ('healthy', 'degraded', 'offline', 'unknown', 'configuration_required')),
  last_run_at timestamptz,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.intelligence_agents is
  'RuffOps Intelligence specialist agent configuration. Runtime state is in intelligence_runs.';

-- ---------------------------------------------------------------------------
-- Durable runs / orchestration
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_runs (
  id uuid primary key default gen_random_uuid(),
  agent_id text not null references public.intelligence_agents(id) on delete restrict,
  parent_run_id uuid references public.intelligence_runs(id) on delete set null,
  correlation_id text not null,
  idempotency_key text not null,
  trigger_type text not null
    check (trigger_type in (
      'manual',
      'scheduled',
      'event',
      'delegation',
      'conversation',
      'recovery'
    )),
  trigger_ref text,
  status text not null default 'queued'
    check (status in (
      'queued',
      'assigned',
      'gathering_data',
      'analyzing',
      'reviewing_evidence',
      'waiting_for_dependency',
      'awaiting_approval',
      'blocked',
      'completed',
      'failed',
      'retrying',
      'cancelled',
      'provider_unavailable'
    )),
  priority integer not null default 50
    check (priority >= 0 and priority <= 100),
  objective text not null,
  input_payload jsonb not null default '{}'::jsonb,
  checkpoint_json jsonb not null default '{}'::jsonb,
  result_summary text,
  result_json jsonb not null default '{}'::jsonb,
  error_summary text,
  lease_owner text,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0
    check (attempt_count >= 0 and attempt_count <= 20),
  max_attempts integer not null default 3
    check (max_attempts >= 1 and max_attempts <= 20),
  timeout_ms integer not null default 90000
    check (timeout_ms >= 5000 and timeout_ms <= 600000),
  started_at timestamptz,
  finished_at timestamptz,
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists intelligence_runs_idempotency_uidx
  on public.intelligence_runs (idempotency_key);

create index if not exists intelligence_runs_agent_status_idx
  on public.intelligence_runs (agent_id, status, created_at desc);

create index if not exists intelligence_runs_correlation_idx
  on public.intelligence_runs (correlation_id, created_at desc);

create index if not exists intelligence_runs_lease_idx
  on public.intelligence_runs (status, lease_expires_at)
  where status in ('queued', 'assigned', 'gathering_data', 'analyzing', 'reviewing_evidence', 'retrying');

create index if not exists intelligence_runs_parent_idx
  on public.intelligence_runs (parent_run_id)
  where parent_run_id is not null;

-- ---------------------------------------------------------------------------
-- Append-only run events (activity / audit within a run)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.intelligence_runs(id) on delete cascade,
  agent_id text not null references public.intelligence_agents(id) on delete restrict,
  event_type text not null,
  status text,
  message text not null,
  evidence_refs jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists intelligence_events_run_idx
  on public.intelligence_events (run_id, occurred_at asc);

create index if not exists intelligence_events_agent_idx
  on public.intelligence_events (agent_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Findings (deduplicated operational intelligence)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_findings (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  agent_id text not null references public.intelligence_agents(id) on delete restrict,
  run_id uuid references public.intelligence_runs(id) on delete set null,
  department text not null,
  severity text not null
    check (severity in ('critical', 'high', 'attention', 'informational')),
  title text not null,
  summary text not null,
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'in_progress', 'resolved', 'reopened', 'dismissed')),
  action_level integer not null default 1
    check (action_level in (1, 2, 3, 4)),
  evidence_json jsonb not null default '[]'::jsonb,
  data_freshness_at timestamptz,
  source_modules jsonb not null default '[]'::jsonb,
  assigned_owner_admin_id uuid references public.admin_users(id) on delete set null,
  acknowledged_at timestamptz,
  acknowledged_by_admin_id uuid references public.admin_users(id) on delete set null,
  resolved_at timestamptz,
  resolved_by_admin_id uuid references public.admin_users(id) on delete set null,
  resolution_notes text,
  occurrence_count integer not null default 1
    check (occurrence_count >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists intelligence_findings_fingerprint_uidx
  on public.intelligence_findings (fingerprint);

create index if not exists intelligence_findings_status_severity_idx
  on public.intelligence_findings (status, severity, last_seen_at desc);

create index if not exists intelligence_findings_agent_idx
  on public.intelligence_findings (agent_id, last_seen_at desc);

create index if not exists intelligence_findings_department_idx
  on public.intelligence_findings (department, last_seen_at desc);

-- ---------------------------------------------------------------------------
-- Evidence references (pointers to authoritative records — avoid PII duplication)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_evidence (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid references public.intelligence_findings(id) on delete cascade,
  run_id uuid references public.intelligence_runs(id) on delete cascade,
  source_module text not null,
  source_record_type text,
  source_record_id text,
  label text not null,
  detail text,
  observed_at timestamptz,
  freshness_at timestamptz,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (finding_id is not null or run_id is not null)
);

create index if not exists intelligence_evidence_finding_idx
  on public.intelligence_evidence (finding_id, created_at desc)
  where finding_id is not null;

create index if not exists intelligence_evidence_run_idx
  on public.intelligence_evidence (run_id, created_at desc)
  where run_id is not null;

create index if not exists intelligence_evidence_source_idx
  on public.intelligence_evidence (source_module, source_record_type, source_record_id);

-- ---------------------------------------------------------------------------
-- Recommendations (Level 2 drafts)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_recommendations (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid references public.intelligence_findings(id) on delete set null,
  run_id uuid references public.intelligence_runs(id) on delete set null,
  agent_id text not null references public.intelligence_agents(id) on delete restrict,
  title text not null,
  body text not null,
  action_level integer not null default 2
    check (action_level in (1, 2, 3, 4)),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'expired', 'executed', 'cancelled')),
  rationale text,
  expected_impact text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists intelligence_recommendations_status_idx
  on public.intelligence_recommendations (status, created_at desc);

create index if not exists intelligence_recommendations_finding_idx
  on public.intelligence_recommendations (finding_id)
  where finding_id is not null;

-- ---------------------------------------------------------------------------
-- Human approval requests (Level 3)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_approvals (
  id uuid primary key default gen_random_uuid(),
  recommendation_id uuid references public.intelligence_recommendations(id) on delete cascade,
  finding_id uuid references public.intelligence_findings(id) on delete set null,
  run_id uuid references public.intelligence_runs(id) on delete set null,
  agent_id text not null references public.intelligence_agents(id) on delete restrict,
  action_key text not null,
  action_scope jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired', 'executed', 'cancelled')),
  requested_by_agent boolean not null default true,
  requested_by_admin_id uuid references public.admin_users(id) on delete set null,
  reviewer_admin_id uuid references public.admin_users(id) on delete set null,
  reviewer_notes text,
  expires_at timestamptz not null,
  reviewed_at timestamptz,
  executed_at timestamptz,
  execution_result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists intelligence_approvals_status_idx
  on public.intelligence_approvals (status, expires_at);

create index if not exists intelligence_approvals_reviewer_idx
  on public.intelligence_approvals (reviewer_admin_id, created_at desc)
  where reviewer_admin_id is not null;

-- ---------------------------------------------------------------------------
-- Conversations (Ask Grok)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_conversations (
  id uuid primary key default gen_random_uuid(),
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  title text,
  status text not null default 'active'
    check (status in ('active', 'archived')),
  correlation_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.intelligence_conversation_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.intelligence_conversations(id) on delete cascade,
  role text not null
    check (role in ('user', 'assistant', 'system', 'tool')),
  agent_id text references public.intelligence_agents(id) on delete set null,
  run_id uuid references public.intelligence_runs(id) on delete set null,
  content text not null,
  evidence_json jsonb not null default '[]'::jsonb,
  uncertainty_notes text,
  created_at timestamptz not null default now()
);

create index if not exists intelligence_conversations_creator_idx
  on public.intelligence_conversations (created_by_admin_id, updated_at desc);

create index if not exists intelligence_conversation_messages_idx
  on public.intelligence_conversation_messages (conversation_id, created_at asc);

-- ---------------------------------------------------------------------------
-- Provider usage / budget accounting
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_usage (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'xai',
  model text not null,
  run_id uuid references public.intelligence_runs(id) on delete set null,
  agent_id text references public.intelligence_agents(id) on delete set null,
  conversation_id uuid references public.intelligence_conversations(id) on delete set null,
  operation text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  estimated_cost_usd numeric(12, 6) not null default 0,
  actual_cost_usd numeric(12, 6),
  reserved boolean not null default false,
  reservation_id text,
  business_date date not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists intelligence_usage_business_date_idx
  on public.intelligence_usage (business_date, provider);

create index if not exists intelligence_usage_run_idx
  on public.intelligence_usage (run_id)
  where run_id is not null;

create unique index if not exists intelligence_usage_reservation_uidx
  on public.intelligence_usage (reservation_id)
  where reservation_id is not null;

-- ---------------------------------------------------------------------------
-- Notification delivery dedupe
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_notifications (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid references public.intelligence_findings(id) on delete cascade,
  channel text not null default 'in_app',
  dedupe_key text not null,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed', 'suppressed')),
  payload jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists intelligence_notifications_dedupe_uidx
  on public.intelligence_notifications (dedupe_key);

-- ---------------------------------------------------------------------------
-- Audit trail
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_audit (
  id uuid primary key default gen_random_uuid(),
  actor_admin_id uuid references public.admin_users(id) on delete set null,
  actor_email text,
  action text not null,
  entity_type text not null,
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  correlation_id text,
  created_at timestamptz not null default now()
);

create index if not exists intelligence_audit_created_idx
  on public.intelligence_audit (created_at desc);

create index if not exists intelligence_audit_entity_idx
  on public.intelligence_audit (entity_type, entity_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Compact operational snapshots for agent tools (avoid re-hitting Gingr)
-- ---------------------------------------------------------------------------
create table if not exists public.intelligence_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_key text not null,
  source_module text not null,
  payload jsonb not null default '{}'::jsonb,
  freshness_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create unique index if not exists intelligence_snapshots_key_uidx
  on public.intelligence_snapshots (snapshot_key);

create index if not exists intelligence_snapshots_expires_idx
  on public.intelligence_snapshots (expires_at);

-- ---------------------------------------------------------------------------
-- RLS deny-all (server service-role only)
-- ---------------------------------------------------------------------------
alter table public.intelligence_agents enable row level security;
alter table public.intelligence_runs enable row level security;
alter table public.intelligence_events enable row level security;
alter table public.intelligence_findings enable row level security;
alter table public.intelligence_evidence enable row level security;
alter table public.intelligence_recommendations enable row level security;
alter table public.intelligence_approvals enable row level security;
alter table public.intelligence_conversations enable row level security;
alter table public.intelligence_conversation_messages enable row level security;
alter table public.intelligence_usage enable row level security;
alter table public.intelligence_notifications enable row level security;
alter table public.intelligence_audit enable row level security;
alter table public.intelligence_snapshots enable row level security;

create policy "No public intelligence agents" on public.intelligence_agents for all using (false);
create policy "No public intelligence runs" on public.intelligence_runs for all using (false);
create policy "No public intelligence events" on public.intelligence_events for all using (false);
create policy "No public intelligence findings" on public.intelligence_findings for all using (false);
create policy "No public intelligence evidence" on public.intelligence_evidence for all using (false);
create policy "No public intelligence recommendations" on public.intelligence_recommendations for all using (false);
create policy "No public intelligence approvals" on public.intelligence_approvals for all using (false);
create policy "No public intelligence conversations" on public.intelligence_conversations for all using (false);
create policy "No public intelligence conversation messages" on public.intelligence_conversation_messages for all using (false);
create policy "No public intelligence usage" on public.intelligence_usage for all using (false);
create policy "No public intelligence notifications" on public.intelligence_notifications for all using (false);
create policy "No public intelligence audit" on public.intelligence_audit for all using (false);
create policy "No public intelligence snapshots" on public.intelligence_snapshots for all using (false);

-- ---------------------------------------------------------------------------
-- Seed specialist agents
-- ---------------------------------------------------------------------------
insert into public.intelligence_agents (
  id, display_name, department, responsibility, system_instructions, approved_tools,
  execution_frequency_minutes, visual_identity
) values
(
  'grok_command',
  'Grok Command',
  'executive',
  'Executive Intelligence Director — coordinate specialists, correlate findings, produce briefings.',
  $instr$You are Grok Command, the Executive Intelligence Director for RuffOps / Fitdog.
Coordinate specialist agents. Never fabricate consensus or claim an investigation occurred when no specialist ran.
Every claim must cite tool evidence with timestamps and freshness. Distinguish facts from inference.
Never execute Level 3 or Level 4 actions. Never diagnose animals or override care instructions.
If data is unavailable, say so clearly.$instr$,
  '["get_operations_snapshot","get_system_health","get_integration_health","get_client_issue_summary","get_revenue_summary","get_staff_coverage","get_marketing_summary","create_recommendation","create_approval_request"]'::jsonb,
  60,
  '{"silhouette":"director","accent":"#67e8f9","station":"command"}'::jsonb
),
(
  'atlas',
  'Atlas',
  'operations',
  'Dog Operations Intelligence — Gingr/RuffOps floor, capacity, rotations, enrichment, body checks.',
  $instr$You are Atlas, Dog Operations Intelligence for RuffOps.
Analyze authorized operational snapshots only. Never change dog status, yard assignment, meds, feeding, or restrictions.
Escalate safety observations to authorized staff. Cite evidence and freshness. Never invent dog counts.$instr$,
  '["get_operations_snapshot","get_dog_status_exceptions","get_yard_capacity","get_rotation_status","get_enrichment_status","get_body_check_completion","get_boarding_departures","create_recommendation"]'::jsonb,
  15,
  '{"silhouette":"operations","accent":"#2dd4bf","station":"floor"}'::jsonb
),
(
  'scout',
  'Scout',
  'transportation',
  'Transportation and External Intelligence — fleet, routes, weather, environmental risk.',
  $instr$You are Scout, Transportation and External Intelligence for RuffOps.
Never infer precise vehicle location or traffic without supporting data.
Never modify routes, send client messages, or dispatch drivers without Level 3 approval.
Cite sources. Mark unavailable external feeds honestly.$instr$,
  '["get_fleet_summary","get_transportation_exceptions","search_authorized_external_sources","create_recommendation","create_approval_request"]'::jsonb,
  30,
  '{"silhouette":"transport","accent":"#38bdf8","station":"fleet"}'::jsonb
),
(
  'sentinel',
  'Sentinel',
  'infrastructure',
  'Infrastructure and System Reliability — Workers, Supabase, integrations, freshness, errors.',
  $instr$You are Sentinel, Infrastructure and System Reliability for RuffOps.
Never receive or request raw secrets, tokens, passwords, or unrestricted credentials.
Recommend engineering fixes and Cursor-ready remediation tasks. Never deploy, migrate, or change DNS.
Use sanitized health data only.$instr$,
  '["get_system_health","get_whiteboard_freshness","get_integration_health","get_sanitized_error_summary","create_recommendation"]'::jsonb,
  5,
  '{"silhouette":"sre","accent":"#94a3b8","station":"observability"}'::jsonb
),
(
  'meridian',
  'Meridian',
  'business',
  'Business and Financial Intelligence — utilization, packages, authorized revenue summaries.',
  $instr$You are Meridian, Business and Financial Intelligence for RuffOps.
Never invent financial figures. Distinguish gross sales, net revenue, payments, refunds, taxes, credits, and balances.
Never label revenue as profit without verified expense data. Forecasts must include assumptions and uncertainty.$instr$,
  '["get_revenue_summary","get_service_utilization","create_recommendation"]'::jsonb,
  360,
  '{"silhouette":"finance","accent":"#a78bfa","station":"analytics"}'::jsonb
),
(
  'harbor',
  'Harbor',
  'client_experience',
  'Client Experience Intelligence — complaints, requests, recovery, categorization quality.',
  $instr$You are Harbor, Client Experience Intelligence for RuffOps.
Watch for misclassified general staff complaints/requests as groomer requests.
Never send communications, issue refunds, promise compensation, or admit liability without Level 3 approval.
Draft only. Cite unresolved ages and categories.$instr$,
  '["get_client_issue_summary","get_unresolved_requests","create_recommendation","create_approval_request"]'::jsonb,
  30,
  '{"silhouette":"experience","accent":"#fbbf24","station":"support"}'::jsonb
),
(
  'nexus',
  'Nexus',
  'workforce',
  'Workforce and Training Intelligence — coverage, checklists, training, handoffs.',
  $instr$You are Nexus, Workforce and Training Intelligence for RuffOps.
Restrict sensitive workforce detail. Never make disciplinary, termination, compensation, hiring, or promotion decisions.
Do not invent employee performance scores or infer protected characteristics.$instr$,
  '["get_staff_coverage","get_training_compliance","get_training_schedule","create_recommendation"]'::jsonb,
  60,
  '{"silhouette":"workforce","accent":"#34d399","station":"people"}'::jsonb
),
(
  'pixel',
  'Pixel',
  'marketing',
  'Marketing and Growth Intelligence — campaigns, CAST-TV, retention, industry research.',
  $instr$You are Pixel, Marketing and Growth Intelligence for RuffOps / Fitdog.
Respect Fitdog trademark and approved visual identity. Never distort the logo.
Never publish advertisements or promotions without Level 3 approval. Draft only.$instr$,
  '["get_marketing_summary","search_authorized_external_sources","create_recommendation","create_approval_request"]'::jsonb,
  360,
  '{"silhouette":"marketing","accent":"#fb7185","station":"studio"}'::jsonb
)
on conflict (id) do nothing;
