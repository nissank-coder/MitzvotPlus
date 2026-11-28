-- Fault injection for the friends and cheers tests (CI step "must FAIL"): two plausible regressions –
-- a friend's learning shown whatever the friend chose, and the same entry cheered twice by one friend.
-- Applied after the migrations; the database tests must then fail.
alter table public.learning_kudos drop constraint learning_kudos_from_user_event_id_key;
create or replace function private.shares_learning(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select private.consent_social(u)
$$;
