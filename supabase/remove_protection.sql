-- Removes only the guard. Leaves all learning records in place.
begin;
drop trigger if exists kr_guard_progress_revision on public.user_progress;
drop function if exists public.kr_guard_progress_revision();
commit;
