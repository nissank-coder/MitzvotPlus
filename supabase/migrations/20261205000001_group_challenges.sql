-- Group challenges and "תהילים יחד" (owner's decision 02.12.2026: "שיהיה אתגרים מול עוד משתמשים").
--
-- 1. A second definition: tehillim-5-of-7 – at least 5 tehillim DAYS within 7 days. A tehillim day is
--    a local date with at least one live (not voided) 'tehillim' entry the user backed up. Like the
--    learning challenge, the server counts from the backed-up events only – never a number the app sends.
--    Only the count of days is shared, never an entry, a chapter, a time or a note.
-- 2. Groups: a challenge may hold up to 6 members (max_members). A pair works exactly as before (it
--    starts when the second member joins). A group stays pending while friends join through personal
--    invitations (or one shared code each), and starts when its creator taps "start" with at least two
--    members, or by itself when it is full. Every invitation is still single-use.
-- 3. Ranking in a group: by days, among the members the viewer may see (visible, not left, no block,
--    social consent). Equal days share a place. Said before joining, like the pair comparison.
-- Privacy and access are unchanged: tables reachable only through these functions; members only.

alter table public.together_challenges drop constraint together_challenges_definition_check;
alter table public.together_challenges add constraint together_challenges_definition_check
  check (definition in ('learn-3-of-7', 'tehillim-5-of-7'));
alter table public.together_challenges add column max_members int not null default 2 check (max_members between 2 and 6);

-- ============================================================ definitions
create or replace function private.together_target(def text) returns int language sql immutable as $$
  select case def when 'learn-3-of-7' then 3 when 'tehillim-5-of-7' then 5 end
$$;
create or replace function private.together_days(def text) returns int language sql immutable as $$
  select case def when 'learn-3-of-7' then 7 when 'tehillim-5-of-7' then 7 end
$$;
-- Live tehillim days of a user in [d0, d1].
create function private.together_tehillim_days(u uuid, d0 date, d1 date) returns int
language sql stable security definer set search_path = public as $$
  select count(distinct e.local_date)::int
  from public.activity_events e
  where e.user_id = u and e.operation = 'create' and e.action_type = 'tehillim'
    and e.local_date between d0 and d1
    and not exists (select 1 from public.activity_events v where v.user_id = u and v.operation = 'void' and v.target_event_id = e.event_id)
$$;
-- The counted days for a definition.
create function private.together_count(def text, u uuid, d0 date, d1 date) returns int
language sql stable security definer set search_path = public as $$
  select case def when 'tehillim-5-of-7' then private.together_tehillim_days(u, d0, d1)
                  else private.together_learning_days(u, d0, d1) end
$$;
create function private.together_active_members(cid uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.together_members where challenge_id = cid and left_at is null
$$;
revoke all on function private.together_tehillim_days(uuid, date, date), private.together_count(text, uuid, date, date),
  private.together_active_members(uuid) from public, anon, authenticated;

-- A valid invitation for user u, or null (one answer for every failure). A full group takes nobody.
create or replace function private.together_invite_for(p_code text, u uuid) returns public.together_invites
language plpgsql stable security definer set search_path = public as $$
declare inv public.together_invites; c public.together_challenges;
begin
  select * into inv from public.together_invites where code = upper(trim(coalesce(p_code, ''))) and kind = 'challenge';
  if not found or inv.used_at is not null or inv.expires_at < now() or inv.inviter = u
     or (inv.invitee is not null and inv.invitee <> u)
     or not private.consent_social(inv.inviter) or private.blocked_between(u, inv.inviter) then return null; end if;
  select * into c from public.together_challenges where id = inv.challenge_id;
  if not found or private.together_state(c) <> 'pending'
     or not exists (select 1 from public.together_members m where m.challenge_id = c.id and m.user_id = inv.inviter and m.left_at is null)
     or exists (select 1 from public.together_members m where m.challenge_id = c.id and m.user_id = u)
     or private.together_active_members(c.id) >= c.max_members then return null; end if;
  -- In a group, nobody joins next to a member they blocked or who blocked them.
  if exists (select 1 from public.together_members m where m.challenge_id = c.id and m.left_at is null and private.blocked_between(u, m.user_id)) then
    return null;
  end if;
  return inv;
end $$;
revoke all on function private.together_invite_for(text, uuid) from public, anon, authenticated;

-- ============================================================ preview and join
create or replace function public.preview_challenge_invite(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); inv public.together_invites; c public.together_challenges;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform public.hit_rate_limit('together_preview', 30, interval '1 hour');
  inv := private.together_invite_for(p_code, u);
  if inv.code is null then return jsonb_build_object('state', 'invalid'); end if;
  select * into c from public.together_challenges where id = inv.challenge_id;
  return jsonb_build_object('state', 'ok', 'inviter', private.together_name(inv.inviter), 'definition', c.definition,
    'target', private.together_target(c.definition), 'days', private.together_days(c.definition), 'expiresAt', inv.expires_at,
    'group', c.max_members > 2, 'maxMembers', c.max_members, 'members', private.together_active_members(c.id));
end $$;

create or replace function public.join_challenge_invite(p_code text, p_accept_terms boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); inv public.together_invites; c public.together_challenges; d date;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('together_join', 20, interval '1 hour');
  if p_accept_terms is not true then return jsonb_build_object('state', 'terms_required'); end if;
  perform 1 from public.together_invites where code = upper(trim(coalesce(p_code, ''))) for update;
  inv := private.together_invite_for(p_code, u);
  if inv.code is null then return jsonb_build_object('state', 'invalid'); end if;
  select * into c from public.together_challenges where id = inv.challenge_id for update;
  if private.together_active_members(c.id) >= c.max_members then return jsonb_build_object('state', 'invalid'); end if;
  insert into public.together_members (challenge_id, user_id) values (c.id, u) on conflict do nothing;
  update public.together_invites set used_by = u, used_at = now() where code = inv.code;
  -- A pair starts now; a group starts when its creator says so, or now if it just became full.
  if c.max_members = 2 or private.together_active_members(c.id) >= c.max_members then
    d := private.together_today(c);
    update public.together_challenges set status = 'active', start_date = d, end_date = d + private.together_days(c.definition) - 1 where id = c.id;
    delete from public.together_invites where challenge_id = c.id and used_at is null;
  end if;
  return jsonb_build_object('state', 'joined', 'challengeId', c.id);
end $$;

-- ============================================================ groups
-- A group challenge with personal invitations for chosen friends (1–5), each usable only by that friend.
create function public.create_group_challenge(p_definition text, p_tz text default 'Asia/Jerusalem', p_invitees uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u uuid := auth.uid(); tz text; cid uuid; f uuid; c text; n int := 0; people uuid[];
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('together_invite', 20, interval '1 day');
  if private.together_target(p_definition) is null then raise exception 'bad_definition' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x), '{}') into people from unnest(coalesce(p_invitees, '{}')) x where x is not null;
  if cardinality(people) > 5 then raise exception 'bad_request' using errcode = '22023'; end if;
  foreach f in array people loop
    if f = u or private.blocked_between(u, f) or not (private.friends(u, f) or private.shared_challenge(u, f)) then
      raise exception 'unavailable' using errcode = 'P0404';
    end if;
  end loop;
  tz := case when exists (select 1 from pg_timezone_names where name = p_tz) then p_tz else 'Asia/Jerusalem' end;
  if (select count(*) from public.together_members m join public.together_challenges ch on ch.id = m.challenge_id
      where m.user_id = u and m.left_at is null and ch.status = 'pending') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0429';
  end if;
  insert into public.together_challenges (definition, tz, created_by, max_members) values (p_definition, tz, u, 6) returning id into cid;
  insert into public.together_members (challenge_id, user_id) values (cid, u);
  foreach f in array people loop
    loop
      c := private.together_new_code();
      begin
        insert into public.together_invites (code, challenge_id, inviter, invitee) values (c, cid, u, f);
        exit;
      exception when unique_violation then -- another code
      end;
    end loop;
    n := n + 1;
  end loop;
  return jsonb_build_object('challengeId', cid, 'invited', n);
end $$;

-- One more invitation to a pending group, by its creator: for a friend (in the app) or a code to send.
create function public.add_group_invite(p_challenge uuid, p_invitee uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u uuid := auth.uid(); c public.together_challenges; code text; inv public.together_invites;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('together_invite', 20, interval '1 day');
  select * into c from public.together_challenges where id = p_challenge for update;
  if not found or c.created_by <> u or c.max_members = 2 or private.together_state(c) <> 'pending'
     or not exists (select 1 from public.together_members where challenge_id = c.id and user_id = u and left_at is null) then
    raise exception 'unavailable' using errcode = 'P0404';
  end if;
  if p_invitee is not null and (p_invitee = u or private.blocked_between(u, p_invitee)
     or not (private.friends(u, p_invitee) or private.shared_challenge(u, p_invitee))
     or exists (select 1 from public.together_members where challenge_id = c.id and user_id = p_invitee)
     or exists (select 1 from public.together_invites where challenge_id = c.id and invitee = p_invitee and used_at is null and expires_at > now())) then
    raise exception 'unavailable' using errcode = 'P0404';
  end if;
  -- Members and open invitations together never exceed the group's size.
  if private.together_active_members(c.id)
     + (select count(*)::int from public.together_invites where challenge_id = c.id and used_at is null and expires_at > now()) >= c.max_members then
    raise exception 'group_full' using errcode = 'P0409';
  end if;
  loop
    code := private.together_new_code();
    begin
      insert into public.together_invites (code, challenge_id, inviter, invitee) values (code, c.id, u, p_invitee) returning * into inv;
      exit;
    exception when unique_violation then -- another code
    end;
  end loop;
  return jsonb_build_object('code', inv.code, 'challengeId', c.id, 'expiresAt', inv.expires_at);
end $$;

-- "Start now": the creator starts a pending group that has at least two members. Open invitations end.
create function public.start_group_challenge(p_challenge uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c public.together_challenges; d date;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into c from public.together_challenges where id = p_challenge for update;
  if not found or c.created_by <> u or c.max_members = 2 or private.together_state(c) <> 'pending'
     or not exists (select 1 from public.together_members where challenge_id = c.id and user_id = u and left_at is null) then
    raise exception 'unavailable' using errcode = 'P0404';
  end if;
  if private.together_active_members(c.id) < 2 then return jsonb_build_object('state', 'needs_members'); end if;
  d := private.together_today(c);
  update public.together_challenges set status = 'active', start_date = d, end_date = d + private.together_days(c.definition) - 1 where id = c.id;
  delete from public.together_invites where challenge_id = c.id and used_at is null;
  return jsonb_build_object('state', 'started', 'startDate', d);
end $$;

-- ============================================================ reading
create or replace function public.my_together() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return jsonb_build_object(
    'challenges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'definition', c.definition, 'state', private.together_state(c), 'startDate', c.start_date, 'endDate', c.end_date,
        'target', private.together_target(c.definition), 'days', private.together_days(c.definition), 'createdByMe', c.created_by = u,
        'group', c.max_members > 2, 'maxMembers', c.max_members, 'members', private.together_active_members(c.id),
        -- A finished challenge: did I reach the goal (counts toward the "together" rank in the app).
        'met', case when private.together_state(c) = 'finished'
                    then private.together_count(c.definition, u, c.start_date, c.end_date) >= private.together_target(c.definition) end,
        'invite', (select jsonb_build_object('code', i.code, 'expiresAt', i.expires_at) from public.together_invites i
                   where i.challenge_id = c.id and i.inviter = u and i.invitee is null and i.used_at is null and i.expires_at > now()
                   order by i.created_at desc limit 1),
        -- A pending group: who was invited and has not answered yet (names of friends only).
        'pendingInvitees', case when c.max_members > 2 and private.together_state(c) = 'pending' then coalesce((
          select jsonb_agg(private.together_name(i.invitee) order by i.created_at) from public.together_invites i
          where i.challenge_id = c.id and i.inviter = u and i.invitee is not null and i.used_at is null and i.expires_at > now()), '[]'::jsonb) end)
        order by c.created_at desc)
      from public.together_challenges c join public.together_members m on m.challenge_id = c.id
      where m.user_id = u and m.left_at is null and c.status <> 'cancelled'), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('code', i.code, 'inviter', private.together_name(i.inviter), 'expiresAt', i.expires_at,
                         'friend', private.friends(u, i.inviter), 'definition', ch.definition, 'group', ch.max_members > 2))
      from public.together_invites i join public.together_challenges ch on ch.id = i.challenge_id
      where i.invitee = u and (private.together_invite_for(i.code, u)).code is not null), '[]'::jsonb));
end $$;

create or replace function public.together_progress(p_challenge uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  u uuid := auth.uid(); c public.together_challenges; st text; today date; upto date; target int;
  members jsonb; mine int; best_other int; outcome text; place int; seen int;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform public.hit_rate_limit('together_read', 600, interval '1 hour');
  select * into c from public.together_challenges where id = p_challenge;
  if not found or not exists (select 1 from public.together_members m where m.challenge_id = c.id and m.user_id = u and m.left_at is null) then
    return jsonb_build_object('state', 'unavailable');
  end if;
  st := private.together_state(c);
  today := private.together_today(c);
  target := private.together_target(c.definition);
  upto := least(coalesce(c.end_date, today), today);
  select jsonb_agg(row_to_json(x)::jsonb order by x."isMe" desc, x.name) into members from (
    select m.user_id as "userId", m.user_id = u as "isMe", private.together_name(m.user_id) as name,
      case when m.left_at is not null then 'left'
           when m.user_id <> u and (private.blocked_between(u, m.user_id) or not private.consent_social(m.user_id)) then 'hidden'
           else 'visible' end as visibility,
      case when c.start_date is null or m.left_at is not null
             or (m.user_id <> u and (private.blocked_between(u, m.user_id) or not private.consent_social(m.user_id))) then null
           else private.together_count(c.definition, m.user_id, c.start_date, upto) end as days,
      (select count(*) from public.together_cheers k where k.challenge_id = c.id and k.to_user = m.user_id)::int as "cheersReceived",
      exists (select 1 from public.together_cheers k where k.challenge_id = c.id and k.from_user = u and k.to_user = m.user_id and k.day = today) as "cheeredToday"
    from public.together_members m where m.challenge_id = c.id) x;
  if st = 'finished' then
    select (e->>'days')::int into mine from jsonb_array_elements(members) e where (e->>'isMe')::boolean;
    select max((e->>'days')::int), count(*) into best_other, seen from jsonb_array_elements(members) e
      where not (e->>'isMe')::boolean and e->>'visibility' = 'visible';
    select 1 + count(*) into place from jsonb_array_elements(members) e
      where not (e->>'isMe')::boolean and e->>'visibility' = 'visible' and (e->>'days')::int > coalesce(mine, 0);
    outcome := case when best_other is null then 'alone' when mine > best_other then 'first' when mine = best_other then 'tie' else 'second' end;
  end if;
  return jsonb_build_object('state', st, 'definition', c.definition, 'target', target, 'days', private.together_days(c.definition),
    'startDate', c.start_date, 'endDate', c.end_date, 'today', today, 'closesOn', c.end_date + 1, 'members', coalesce(members, '[]'::jsonb),
    'group', c.max_members > 2, 'maxMembers', c.max_members, 'createdByMe', c.created_by = u,
    'result', case when st = 'finished' then jsonb_build_object('outcome', outcome, 'met', coalesce(mine, 0) >= target,
      'place', place, 'of', 1 + coalesce(seen, 0)) end);
end $$;

-- ============================================================ leaving and another round
-- Leaving a pending pair, or a pending group I created, cancels it; another member leaving a pending
-- group only leaves it.
create or replace function public.leave_together(p_challenge uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c public.together_challenges;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into c from public.together_challenges where id = p_challenge for update;
  if not found then return; end if;
  update public.together_members set left_at = now() where challenge_id = c.id and user_id = u and left_at is null;
  delete from public.together_invites where challenge_id = c.id and inviter = u and used_at is null;
  if c.status = 'pending' and (c.max_members = 2 or c.created_by = u) then
    update public.together_challenges set status = 'cancelled' where id = c.id;
    delete from public.together_invites where challenge_id = c.id and used_at is null;
  end if;
end $$;

-- Another round: a pair re-invites the partner; a group re-invites every member still in it.
create or replace function public.rematch_together(p_challenge uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); partner uuid; c public.together_challenges; people uuid[];
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into c from public.together_challenges where id = p_challenge;
  if not found or not exists (select 1 from public.together_members where challenge_id = c.id and user_id = u and left_at is null) then
    raise exception 'unavailable' using errcode = 'P0404';
  end if;
  if c.max_members > 2 then
    select coalesce(array_agg(m.user_id), '{}') into people from public.together_members m
     where m.challenge_id = c.id and m.user_id <> u and m.left_at is null
       and not private.blocked_between(u, m.user_id) and private.consent_social(m.user_id);
    if cardinality(people) = 0 then raise exception 'unavailable' using errcode = 'P0404'; end if;
    return public.create_group_challenge(c.definition, c.tz, people);
  end if;
  select m.user_id into partner from public.together_members m where m.challenge_id = c.id and m.user_id <> u and m.left_at is null limit 1;
  if partner is null or private.blocked_between(u, partner) then raise exception 'unavailable' using errcode = 'P0404'; end if;
  return public.create_challenge_invite(c.definition, c.tz, partner);
end $$;

revoke all on function public.create_group_challenge(text, text, uuid[]), public.add_group_invite(uuid, uuid),
  public.start_group_challenge(uuid) from public, anon;
grant execute on function public.create_group_challenge(text, text, uuid[]), public.add_group_invite(uuid, uuid),
  public.start_group_challenge(uuid) to authenticated;
