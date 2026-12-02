-- Review of 02.12.2026, R1 and R2.
--
-- R1 – "רק מעכשיו" was two calls (consent, then the floor): a sync between them could upload the
-- earlier history although the user chose "only from now". One function does it in one transaction,
-- under the same row lock that submit_events takes, so an upload sees either neither or both:
--   * display name, backup and social consent together;
--   * "only from now" while backup was off: the floor is set to now – also when the server already
--     holds an older copy (kept as it is, never deleted here); entries recorded on a device while
--     backup was off are then not uploaded;
--   * an open choice after a deletion (backup_decision_pending) is left to that choice;
--   * backup that was already on is not narrowed.
-- R2 – "תודה" marked every unseen cheer, also one that arrived while the celebration was on screen.
-- Only the cheers the app showed are marked now (by their ids); the rest stays unseen.

create function public.enable_social_backup(p_display_name text, p_from_now boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); prof public.profiles; had_history boolean; floor_set boolean := false;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into prof from public.profiles where user_id = u for update;
  if not found then raise exception 'account_deleted' using errcode = 'P0410'; end if;
  if coalesce(trim(p_display_name), '') = '' then raise exception 'bad_request' using errcode = '22023'; end if;
  had_history := exists (select 1 from public.activity_events where user_id = u);
  if p_from_now is true and not prof.consent_cloud_backup and not prof.backup_decision_pending and prof.backup_floor is null then
    update public.profiles set backup_floor = now() where user_id = u;
    floor_set := true;
  end if;
  update public.profiles
     set display_name = left(trim(p_display_name), 30), consent_cloud_backup = true, consent_social = true, consent_updated_at = now()
   where user_id = u;
  return private.backup_state_of(u) || jsonb_build_object('floorSet', floor_set, 'historyOnServer', had_history,
    'decisionPending', (select backup_decision_pending from public.profiles where user_id = u));
end $$;

drop function public.mark_cheers_seen();
create function public.mark_cheers_seen(p_ids text[]) returns int
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); a int; b int;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update public.together_cheers set seen_at = now()
   where to_user = u and seen_at is null and ('c' || id) = any (coalesce(p_ids, '{}'));
  get diagnostics a = row_count;
  update public.learning_kudos set seen_at = now()
   where to_user = u and seen_at is null and ('l' || id) = any (coalesce(p_ids, '{}'));
  get diagnostics b = row_count;
  return a + b;
end $$;

revoke all on function public.enable_social_backup(text, boolean), public.mark_cheers_seen(text[]) from public, anon;
grant execute on function public.enable_social_backup(text, boolean), public.mark_cheers_seen(text[]) to authenticated;
