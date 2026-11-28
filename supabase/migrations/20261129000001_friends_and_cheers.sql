-- "לומדים יחד", part 4 – after the first two-phone test (owner's decisions, 28.11.2026):
--  * Friends: a lasting connection, made by a code (the same 8-character codes as a challenge, one
--    code space) and an explicit "yes" on the other side. From then on a friend can be invited to a
--    challenge inside the app, without a code.
--  * A friend may see WHAT I learned (the name of the learning, the day – never a time, never a note,
--    never another action) only if I chose to share my learning ("share_learning", off by default,
--    and only with social consent). Only the four learning actions; private actions are never even
--    uploaded (action_privacy).
--  * יישר כוח on one learning entry (like kudos): once per entry per friend, a network retry is the
--    same one (request id), and an undone entry can no longer receive one.
--  * A cheers inbox: the challenge cheers and the learning kudos addressed to me, with "seen", so the
--    app can celebrate the new ones once.
--  * Unblocking (the blocker only) and the list of blocked people by name.
--  * An in-app challenge invitation (p_invitee) only to a friend or to someone I already shared a
--    challenge with – not to anybody whose id is known.
-- Blocking still wins over everything: it ends the friendship and removes the kudos both ways.

-- ============================================================ one code space: challenge or friend
alter table public.together_invites add column kind text not null default 'challenge' check (kind in ('challenge', 'friend'));
alter table public.together_invites alter column challenge_id drop not null;
alter table public.together_invites add constraint together_invites_kind_shape check ((kind = 'challenge') = (challenge_id is not null));

-- ============================================================ sharing what I learned
alter table public.profiles add column share_learning boolean not null default false;

create function private.shares_learning(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select private.consent_social(u) and coalesce((select share_learning from public.profiles where user_id = u), false)
$$;
-- The learning track of an entry, only from a fixed list (never free text).
create function private.learning_track(p_action text, p_payload jsonb) returns text language sql immutable as $$
  select case when p_action = 'learningTrack'
               and split_part(coalesce(p_payload->>'refId', ''), ':', 1) in ('dailyHalacha', 'chofetzchaim', 'psalms', 'rambam1', 'mishnayomi', 'dafyomi', 'nachyomi')
              then split_part(p_payload->>'refId', ':', 1) end
$$;
-- A live (not undone) learning entry.
create function private.live_learning(p_user uuid, p_event text, p_op text, p_action text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_op = 'create' and p_action in ('torahStudy', 'dailyTorah', 'learningTrack', 'mitzvahStudy')
    and not exists (select 1 from public.activity_events v where v.user_id = p_user and v.operation = 'void' and v.target_event_id = p_event)
$$;
-- Shared a challenge (any state) – enough to invite again inside the app.
create function private.shared_challenge(a uuid, b uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.together_members x join public.together_members y on y.challenge_id = x.challenge_id
                 where x.user_id = a and y.user_id = b)
$$;

-- ============================================================ kudos on a learning entry
create table public.learning_kudos (
  id bigserial primary key,
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  event_id text not null references public.activity_events(event_id) on delete cascade,
  request_id uuid not null unique,                 -- a retry of the same tap is the same kudos
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  unique (from_user, event_id)                     -- once per entry per friend
);
create index learning_kudos_to on public.learning_kudos (to_user, seen_at);
alter table public.learning_kudos enable row level security;
revoke all on public.learning_kudos from public, anon, authenticated;
alter table public.together_cheers add column seen_at timestamptz;
create index together_cheers_to on public.together_cheers (to_user, seen_at);

revoke all on function private.shares_learning(uuid), private.learning_track(text, jsonb), private.live_learning(uuid, text, text, text),
  private.shared_challenge(uuid, uuid) from public, anon, authenticated;

-- ============================================================ friend invitation
create function public.create_friend_invite() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u uuid := auth.uid(); c text; inv public.together_invites;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('friend_invite', 20, interval '1 day');
  if (select count(*) from public.together_invites where inviter = u and kind = 'friend' and used_at is null and expires_at > now()) >= 10 then
    raise exception 'rate_limited' using errcode = 'P0429';
  end if;
  loop
    c := private.together_new_code();
    begin
      insert into public.together_invites (code, kind, inviter) values (c, 'friend', u) returning * into inv;
      exit;
    exception when unique_violation then -- another code
    end;
  end loop;
  return jsonb_build_object('code', inv.code, 'expiresAt', inv.expires_at);
end $$;

-- A valid friend invitation for u, or null – one answer for every failure (no oracle).
create function private.friend_invite_for(p_code text, u uuid) returns public.together_invites
language plpgsql stable security definer set search_path = public as $$
declare inv public.together_invites;
begin
  select * into inv from public.together_invites where code = upper(trim(coalesce(p_code, ''))) and kind = 'friend';
  if not found or inv.used_at is not null or inv.expires_at < now() or inv.inviter = u
     or not private.consent_social(inv.inviter) or private.blocked_between(u, inv.inviter) then return null; end if;
  return inv;
end $$;
revoke all on function private.friend_invite_for(text, uuid) from public, anon, authenticated;

-- Any code the user typed: what it is and who invites, before anything is decided.
create function public.preview_invite(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); inv public.together_invites; ch jsonb;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  inv := private.friend_invite_for(p_code, u);
  if inv.code is not null then
    perform public.hit_rate_limit('together_preview', 30, interval '1 hour');
    return jsonb_build_object('state', 'ok', 'kind', 'friend', 'inviter', private.together_name(inv.inviter), 'expiresAt', inv.expires_at,
      'alreadyFriends', private.friends(u, inv.inviter));
  end if;
  ch := public.preview_challenge_invite(p_code);
  if ch->>'state' = 'ok' then return ch || jsonb_build_object('kind', 'challenge'); end if;
  -- Said only to the one who blocked: the code is fine, but they blocked its sender.
  if exists (select 1 from public.together_invites i join public.blocks b on b.blocker = u and b.blocked = i.inviter
             where i.code = upper(trim(coalesce(p_code, ''))) and i.used_at is null and i.expires_at > now()) then
    return jsonb_build_object('state', 'blocked_by_me');
  end if;
  return jsonb_build_object('state', 'invalid');
end $$;

-- Becoming friends needs an explicit yes from the one who received the code (the sender said yes by
-- sending it). Sharing one's learning is a separate choice, made here too and changeable later.
create function public.accept_friend_invite(p_code text, p_accept boolean, p_share_learning boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); inv public.together_invites;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('friend_accept', 20, interval '1 hour');
  if p_accept is not true then return jsonb_build_object('state', 'terms_required'); end if;
  perform 1 from public.together_invites where code = upper(trim(coalesce(p_code, ''))) for update;
  inv := private.friend_invite_for(p_code, u);
  if inv.code is null then return jsonb_build_object('state', 'invalid'); end if;
  update public.together_invites set used_by = u, used_at = now() where code = inv.code;
  delete from public.friendships where (requester = u and addressee = inv.inviter) or (requester = inv.inviter and addressee = u);
  insert into public.friendships (requester, addressee, status, responded_at) values (inv.inviter, u, 'accepted', now());
  if p_share_learning is not null then update public.profiles set share_learning = p_share_learning where user_id = u; end if;
  return jsonb_build_object('state', 'friends', 'friend', private.together_name(inv.inviter));
end $$;

create function public.set_share_learning(p_share boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update public.profiles set share_learning = coalesce(p_share, false) where user_id = u;
  return coalesce(p_share, false);
end $$;

-- ============================================================ friends and what they learned
create function public.my_friends() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_from date := current_date - 7;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform public.hit_rate_limit('together_read', 600, interval '1 hour');
  return jsonb_build_object(
    'me', jsonb_build_object('shareLearning', coalesce((select share_learning from public.profiles where user_id = u), false),
                             'social', private.consent_social(u)),
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', f.id, 'name', private.together_name(f.id), 'since', f.since,
        'sharesLearning', private.shares_learning(f.id),
        'learning', case when private.shares_learning(f.id) then coalesce((
          select jsonb_agg(jsonb_build_object('eventId', e.event_id, 'date', e.local_date, 'action', e.action_type, 'track', private.learning_track(e.action_type, e.payload),
                   'kudos', (select count(*) from public.learning_kudos k where k.event_id = e.event_id)::int,
                   'kudosFromMe', exists (select 1 from public.learning_kudos k where k.event_id = e.event_id and k.from_user = u))
                 order by e.local_date desc, e.seq desc)
          from (select * from public.activity_events e0 where e0.user_id = f.id and e0.local_date >= v_from and private.live_learning(e0.user_id, e0.event_id, e0.operation, e0.action_type)
                order by e0.local_date desc, e0.seq desc limit 20) e), '[]'::jsonb) else '[]'::jsonb end)
        order by private.together_name(f.id))
      from (select case when fr.requester = u then fr.addressee else fr.requester end as id, coalesce(fr.responded_at, fr.created_at) as since
            from public.friendships fr where fr.status = 'accepted' and u in (fr.requester, fr.addressee)) f
      where not private.blocked_between(u, f.id) and private.consent_social(f.id)), '[]'::jsonb),
    -- My own recent learning with the kudos it received (only while I share it).
    'myLearning', case when private.shares_learning(u) then coalesce((
      select jsonb_agg(jsonb_build_object('eventId', e.event_id, 'date', e.local_date, 'action', e.action_type, 'track', private.learning_track(e.action_type, e.payload),
               'kudos', (select count(*) from public.learning_kudos k where k.event_id = e.event_id and not private.blocked_between(u, k.from_user))::int)
             order by e.local_date desc, e.seq desc)
      from (select * from public.activity_events e0 where e0.user_id = u and e0.local_date >= v_from and private.live_learning(e0.user_id, e0.event_id, e0.operation, e0.action_type)
            order by e0.local_date desc, e0.seq desc limit 20) e), '[]'::jsonb) else '[]'::jsonb end);
end $$;

create function public.give_learning_kudos(p_event text, p_request uuid) returns text
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); e public.activity_events; n int;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  if p_request is null then raise exception 'bad_request' using errcode = '22023'; end if;
  if exists (select 1 from public.learning_kudos where request_id = p_request and from_user = u) then return 'duplicate'; end if;
  perform public.hit_rate_limit('learning_kudos', 300, interval '1 day');
  select * into e from public.activity_events where event_id = p_event;
  if not found or e.user_id = u or not private.live_learning(e.user_id, e.event_id, e.operation, e.action_type) or e.local_date < current_date - 14
     or not private.friends(u, e.user_id) or not private.shares_learning(e.user_id) then return 'unavailable'; end if;
  insert into public.learning_kudos (from_user, to_user, event_id, request_id) values (u, e.user_id, e.event_id, p_request) on conflict do nothing;
  get diagnostics n = row_count;
  return case when n = 1 then 'ok' else 'already' end;
end $$;

create function public.remove_friend(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  delete from public.friendships where (requester = u and addressee = p_user) or (requester = p_user and addressee = u);
  delete from public.learning_kudos where (from_user = u and to_user = p_user) or (from_user = p_user and to_user = u);
end $$;

-- ============================================================ the cheers inbox
-- Challenge cheers and learning kudos addressed to me; unseen first. Nothing from someone blocked.
create function public.my_cheers(p_unseen_only boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform public.hit_rate_limit('together_read', 600, interval '1 hour');
  return coalesce((
    select jsonb_agg(y.x order by y.at desc) from (
      select u0.x, u0.at from (
        select jsonb_build_object('kind', 'challenge', 'id', 'c' || k.id, 'from', private.together_name(k.from_user), 'at', k.created_at,
                 'seen', k.seen_at is not null, 'day', k.day) as x, k.created_at as at
        from public.together_cheers k
        where k.to_user = u and (not p_unseen_only or k.seen_at is null) and not private.blocked_between(u, k.from_user)
        union all
        select jsonb_build_object('kind', 'learning', 'id', 'l' || k.id, 'from', private.together_name(k.from_user), 'at', k.created_at,
                 'seen', k.seen_at is not null, 'day', e.local_date, 'action', e.action_type, 'track', private.learning_track(e.action_type, e.payload)) as x,
               k.created_at as at
        from public.learning_kudos k join public.activity_events e on e.event_id = k.event_id
        where k.to_user = u and (not p_unseen_only or k.seen_at is null) and not private.blocked_between(u, k.from_user)) u0
      order by u0.at desc limit 50) y), '[]'::jsonb);
end $$;

create function public.mark_cheers_seen() returns int
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); a int; b int;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update public.together_cheers set seen_at = now() where to_user = u and seen_at is null;
  get diagnostics a = row_count;
  update public.learning_kudos set seen_at = now() where to_user = u and seen_at is null;
  get diagnostics b = row_count;
  return a + b;
end $$;

-- ============================================================ blocking and unblocking
create or replace function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform public.hit_rate_limit('block', 100, interval '1 day');
  if p_user is null or p_user = u or not exists (select 1 from auth.users where id = p_user) then return; end if;
  insert into public.blocks (blocker, blocked) values (u, p_user) on conflict do nothing;
  delete from public.friendships where (requester = u and addressee = p_user) or (requester = p_user and addressee = u);
  delete from public.kudos k using public.shared_achievements s
  where k.shared_id = s.id and ((k.from_user = u and s.user_id = p_user) or (k.from_user = p_user and s.user_id = u));
  delete from public.learning_kudos where (from_user = u and to_user = p_user) or (from_user = p_user and to_user = u);
end $$;

create function public.my_blocks() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('userId', b.blocked, 'name', private.together_name(b.blocked), 'since', b.created_at) order by b.created_at desc)
                   from public.blocks b where b.blocker = u), '[]'::jsonb);
end $$;

-- Unblocking does not restore a friendship: that needs a new invitation.
create function public.unblock_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  delete from public.blocks where blocker = u and blocked = p_user;
end $$;

-- ============================================================ in-app challenge invitation: friends only
create or replace function public.create_challenge_invite(p_definition text, p_tz text default 'Asia/Jerusalem', p_invitee uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u uuid := auth.uid(); tz text; cid uuid; c text; inv public.together_invites;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('together_invite', 20, interval '1 day');
  if private.together_target(p_definition) is null then raise exception 'bad_definition' using errcode = '22023'; end if;
  if p_invitee is not null and (p_invitee = u or private.blocked_between(u, p_invitee)
     or not (private.friends(u, p_invitee) or private.shared_challenge(u, p_invitee))) then
    raise exception 'unavailable' using errcode = 'P0404';
  end if;
  tz := case when exists (select 1 from pg_timezone_names where name = p_tz) then p_tz else 'Asia/Jerusalem' end;
  if (select count(*) from public.together_members m join public.together_challenges ch on ch.id = m.challenge_id
      where m.user_id = u and m.left_at is null and ch.status = 'pending') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0429';
  end if;
  insert into public.together_challenges (definition, tz, created_by) values (p_definition, tz, u) returning id into cid;
  insert into public.together_members (challenge_id, user_id) values (cid, u);
  loop
    c := private.together_new_code();
    begin
      insert into public.together_invites (code, challenge_id, inviter, invitee) values (c, cid, u, p_invitee) returning * into inv;
      exit;
    exception when unique_violation then -- another code
    end;
  end loop;
  return jsonb_build_object('code', inv.code, 'challengeId', cid, 'expiresAt', inv.expires_at);
end $$;

-- ============================================================ my challenges: the goal reached, the inviter a friend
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
        -- A finished challenge: did I reach the goal (counts toward the "together" rank in the app).
        'met', case when private.together_state(c) = 'finished'
                    then private.together_learning_days(u, c.start_date, c.end_date) >= private.together_target(c.definition) end,
        'invite', (select jsonb_build_object('code', i.code, 'expiresAt', i.expires_at) from public.together_invites i
                   where i.challenge_id = c.id and i.inviter = u and i.used_at is null and i.expires_at > now() limit 1))
        order by c.created_at desc)
      from public.together_challenges c join public.together_members m on m.challenge_id = c.id
      where m.user_id = u and m.left_at is null and c.status <> 'cancelled'), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('code', i.code, 'inviter', private.together_name(i.inviter), 'expiresAt', i.expires_at,
                         'friend', private.friends(u, i.inviter)))
      from public.together_invites i
      where i.invitee = u and (private.together_invite_for(i.code, u)).code is not null), '[]'::jsonb));
end $$;

-- ============================================================ data rights: the export includes all of it
create or replace function public.export_my_data() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.profiles where user_id = u) then raise exception 'account_deleted' using errcode = 'P0410'; end if;
  perform public.hit_rate_limit('export', 10, interval '1 hour');
  return jsonb_build_object(
    'exportedAt', now(),
    'profile', (select to_jsonb(p) from public.profiles p where p.user_id = u),
    'blessingGoals', coalesce((select jsonb_agg(to_jsonb(g) order by g.from_date) from public.blessing_goal_history g where g.user_id = u), '[]'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.seq) from public.activity_events e where e.user_id = u), '[]'),
    'dailyScores', coalesce((select jsonb_agg(to_jsonb(s) order by s.local_date) from public.daily_scores s where s.user_id = u), '[]'),
    'socialProfile', (select to_jsonb(s) from public.social_profiles s where s.user_id = u),
    'friendships', coalesce((select jsonb_agg(to_jsonb(f)) from public.friendships f where u in (f.requester, f.addressee)), '[]'),
    'blocks', coalesce((select jsonb_agg(to_jsonb(b)) from public.blocks b where b.blocker = u), '[]'),
    'invites', coalesce((select jsonb_agg(to_jsonb(i)) from public.invites i where i.inviter = u), '[]'),
    'sharedAchievements', coalesce((select jsonb_agg(to_jsonb(s)) from public.shared_achievements s where s.user_id = u), '[]'),
    'kudosGiven', coalesce((select jsonb_agg(to_jsonb(k)) from public.kudos k where k.from_user = u), '[]'),
    'reports', coalesce((select jsonb_agg(to_jsonb(r)) from public.reports r where r.reporter = u), '[]'),
    'togetherChallenges', coalesce((select jsonb_agg(jsonb_build_object('challengeId', c.id, 'definition', c.definition, 'startDate', c.start_date, 'endDate', c.end_date,
        'status', c.status, 'joinedAt', m.joined_at, 'leftAt', m.left_at, 'createdByMe', c.created_by = u))
      from public.together_members m join public.together_challenges c on c.id = m.challenge_id where m.user_id = u), '[]'),
    'togetherInvitations', coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'challengeId', i.challenge_id, 'createdAt', i.created_at, 'expiresAt', i.expires_at, 'used', i.used_at is not null))
      from public.together_invites i where i.inviter = u), '[]'),
    'togetherCheersGiven', coalesce((select jsonb_agg(jsonb_build_object('challengeId', k.challenge_id, 'day', k.day)) from public.together_cheers k where k.from_user = u), '[]'),
    'togetherCheersReceived', coalesce((select jsonb_agg(jsonb_build_object('challengeId', k.challenge_id, 'day', k.day, 'seenAt', k.seen_at)) from public.together_cheers k where k.to_user = u), '[]'),
    'learningKudosGiven', coalesce((select jsonb_agg(jsonb_build_object('eventId', k.event_id, 'at', k.created_at)) from public.learning_kudos k where k.from_user = u), '[]'),
    'learningKudosReceived', coalesce((select jsonb_agg(jsonb_build_object('eventId', k.event_id, 'at', k.created_at, 'seenAt', k.seen_at)) from public.learning_kudos k where k.to_user = u), '[]')
  );
end $$;

-- ============================================================ grants
revoke all on function public.create_friend_invite(), public.preview_invite(text), public.accept_friend_invite(text, boolean, boolean),
  public.set_share_learning(boolean), public.my_friends(), public.give_learning_kudos(text, uuid), public.remove_friend(uuid),
  public.my_cheers(boolean), public.mark_cheers_seen(), public.my_blocks(), public.unblock_user(uuid) from public, anon;
grant execute on function public.create_friend_invite(), public.preview_invite(text), public.accept_friend_invite(text, boolean, boolean),
  public.set_share_learning(boolean), public.my_friends(), public.give_learning_kudos(text, uuid), public.remove_friend(uuid),
  public.my_cheers(boolean), public.mark_cheers_seen(), public.my_blocks(), public.unblock_user(uuid) to authenticated;
revoke all on function public.block_user(uuid), public.create_challenge_invite(text, text, uuid), public.export_my_data() from public, anon;
grant execute on function public.block_user(uuid), public.create_challenge_invite(text, text, uuid), public.export_my_data() to authenticated;
