-- Follow-on hardening for the additive Brecken tables. Safe to apply after 116.
alter table public.brecken_assessments
  add column if not exists request_fingerprint text,
  add column if not exists staff_notes text,
  add column if not exists actions_taken text;

create unique index if not exists brecken_assessments_request_fingerprint_idx
  on public.brecken_assessments(created_by_user_id, request_fingerprint)
  where request_fingerprint is not null;
create index if not exists brecken_assessments_creator_idx
  on public.brecken_assessments(created_by_user_id, created_at desc);
create index if not exists brecken_findings_assessment_idx
  on public.brecken_assessment_findings(assessment_id, created_at);
create index if not exists brecken_reviews_assessment_idx
  on public.brecken_assessment_reviews(assessment_id, created_at);
