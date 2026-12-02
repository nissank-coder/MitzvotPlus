-- "טבלת הצדיקים" (owner's decision 02.12.2026) – friendly competition among friends, beside the pair
-- challenge and יישר כוח.
--
-- What it counts: participation DAYS, and only days the user confirmed with an explicit
-- "השתתפתי היום". Nothing is derived from the backup and no kind of act, mitzvah, prayer, time or
-- note is ever stored or shown – only "this person took part on this date".
-- Who sees it: only the user and their accepted friends (not blocked), and only people who joined the
-- table themselves (leaderboard_opt_in, off by default) and still have social consent. Withdrawing
-- social consent takes the user out of the table and does not bring them back by itself.
-- Leaving the table deletes its days. Account deletion removes everything (cascade).
-- Periods: the last 7 days, the last 30 days, or all the days – by the caller's own date.

alter table public.profiles add column leaderboard_opt_in boolean not null default false;

create table public.leaderboard_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.leaderboard_days enable row level security;
revoke all on public.leaderboard_days from public, anon, authenticated;

-- Withdrawing social consent leaves the table at once (also when done by set_consent).
create function private.leaderboard_on_consent() returns trigger language plpgsql set search_path = public as $$
begin
  if new.consent_social is false then new.leaderboard_opt_in := false; end if;
  return new;
end $$;
create trigger profiles_leaderboard_consent before update of consent_social, leaderboard_opt_in on public.profiles
  for each row execute function private.leaderboard_on_consent();

-- The caller's local date, by an IANA zone name from the server's own list (never free text).
create function private.local_today(p_tz text) returns date language plpgsql stable set search_path = public as $$
declare z text := coalesce(nullif(trim(p_tz), ''), 'Asia/Jerusalem');
begin
  if not exists (select 1 from pg_timezone_names where name = z) then raise exception 'bad_request' using errcode = '22023'; end if;
  return (now() at time zone z)::date;
end $$;

create function private.on_leaderboard(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select leaderboard_opt_in and consent_social from public.profiles where user_id = u), false)
$$;
revoke all on function private.leaderboard_on_consent(), private.local_today(text), private.on_leaderboard(uuid) from public, anon, authenticated;

-- Join or leave. Leaving deletes the days.
create function public.set_leaderboard(p_join boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  perform 1 from public.profiles where user_id = u for update;
  if not found then raise exception 'account_deleted' using errcode = 'P0410'; end if;
  if p_join is true and not private.consent_social(u) then raise exception 'consent_required' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('leaderboard_set', 30, interval '1 hour');
  update public.profiles set leaderboard_opt_in = coalesce(p_join, false) where user_id = u;
  if p_join is not true then delete from public.leaderboard_days where user_id = u; end if;
  return jsonb_build_object('joined', coalesce(p_join, false));
end $$;

-- "השתתפתי היום" – only today, by the caller's date; a second tap is the same day. p_on false undoes it.
create function public.mark_participation(p_on boolean, p_tz text default 'Asia/Jerusalem') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); d date;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.on_leaderboard(u) then raise exception 'not_joined' using errcode = 'P0403'; end if;
  perform public.hit_rate_limit('leaderboard_mark', 60, interval '1 hour');
  d := private.local_today(p_tz);
  if p_on is true then
    insert into public.leaderboard_days (user_id, day) values (u, d) on conflict do nothing;
  else
    delete from public.leaderboard_days where user_id = u and day = d;
  end if;
  return jsonb_build_object('day', d, 'participated', p_on is true);
end $$;

-- The table: me and my friends who joined it, by participation days in the period.
create function public.leaderboard(p_period text, p_tz text default 'Asia/Jerusalem') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); today date; d0 date; rows jsonb;
begin
  if u is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_period not in ('week', 'month', 'all') then raise exception 'bad_request' using errcode = '22023'; end if;
  if not private.on_leaderboard(u) then return jsonb_build_object('state', 'not_joined'); end if;
  perform public.hit_rate_limit('leaderboard_read', 120, interval '1 hour');
  today := private.local_today(p_tz);
  d0 := case p_period when 'week' then today - 6 when 'month' then today - 29 else date '2000-01-01' end;
  with people as (
    select u as id
    union
    select case when f.requester = u then f.addressee else f.requester end
      from public.friendships f
     where f.status = 'accepted' and u in (f.requester, f.addressee)
  ), counted as (
    select p.id, private.together_name(p.id) as name,
           (select count(*) from public.leaderboard_days l where l.user_id = p.id and l.day between d0 and today)::int as days
      from people p
     where (p.id = u or (private.friends(u, p.id) and private.on_leaderboard(p.id)))
  )
  select coalesce(jsonb_agg(jsonb_build_object('rank', r.rank, 'name', r.name, 'days', r.days, 'me', r.id = u) order by r.rank, r.name), '[]')
    into rows
    from (select c.*, rank() over (order by c.days desc) as rank from counted c order by c.days desc, c.name limit 100) r;
  return jsonb_build_object('state', 'ok', 'period', p_period, 'from', d0, 'to', today,
    'today', exists (select 1 from public.leaderboard_days where user_id = u and day = today), 'rows', rows);
end $$;

revoke all on function public.set_leaderboard(boolean), public.mark_participation(boolean, text), public.leaderboard(text, text) from public, anon;
grant execute on function public.set_leaderboard(boolean), public.mark_participation(boolean, text), public.leaderboard(text, text) to authenticated;

-- The export includes the table: whether I joined (in the profile) and my participation days.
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
    'learningKudosReceived', coalesce((select jsonb_agg(jsonb_build_object('eventId', k.event_id, 'at', k.created_at, 'seenAt', k.seen_at)) from public.learning_kudos k where k.to_user = u), '[]'),
    'leaderboardDays', coalesce((select jsonb_agg(l.day order by l.day) from public.leaderboard_days l where l.user_id = u), '[]')
  );
end $$;
