-- Optional deployment step for sites with older clients. This script makes no changes to
-- stored rows. Verify the existing user_progress table and its per-user policies first.
begin;
create or replace function public.kr_guard_progress_revision()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  old_rev text := old.quiz_scores #>> '{__kr_v2,rev}';
  new_rev text := new.quiz_scores #>> '{__kr_v2,rev}';
begin
  if old_rev is not null and (
     new_rev is null or new_rev = old_rev
     or (new.quiz_scores #>> '{__kr_v2,previous}') is distinct from old_rev
     or (new.quiz_scores #>> '{__kr_v2,version}') is distinct from '2'
     or new.user_id is distinct from old.user_id
  ) then
    raise exception 'Learning record changed. Refresh the application and sync again.'
      using errcode = '40001';
  end if;
  return new;
end;
$$;
drop trigger if exists kr_guard_progress_revision on public.user_progress;
create trigger kr_guard_progress_revision
before update of user_id, mastered_vocab, quiz_scores, last_lesson on public.user_progress
for each row execute function public.kr_guard_progress_revision();
commit;
