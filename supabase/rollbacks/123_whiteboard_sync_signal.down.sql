-- Removes migration 123's whiteboard sync counter. Does not publish live_transition_dogs
-- and does not grant anon or authenticated any column on that table.

set lock_timeout = '3s';
set statement_timeout = '15s';

drop trigger if exists whiteboard_sync_signal_from_transition on public.live_transition_dogs;
drop function if exists public.whiteboard_sync_signal_from_transition();
drop function if exists public.whiteboard_sync_signal_bump(text);
drop table if exists public.whiteboard_sync_signal;
