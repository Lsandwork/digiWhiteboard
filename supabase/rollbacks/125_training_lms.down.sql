-- SCHEMA ROLLBACK ONLY — not an application rollback.
-- Do NOT run on production after staff have training progress or uploaded videos unless you have
-- exported data and owner approval. Dropping these tables destroys LMS completions, sessions,
-- and module metadata (Supabase Storage objects are NOT deleted by this script).
--
-- Application rollback: redeploy the previous Worker version and leave these tables in place.

drop table if exists public.training_lms_activity_events;
drop table if exists public.training_lms_completions;
drop table if exists public.training_lms_playback_sessions;
drop table if exists public.training_lms_modules;
drop table if exists public.training_lms_categories;