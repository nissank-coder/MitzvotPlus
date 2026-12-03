// Database tests (round 12): applies supabase/migrations to a real PostgreSQL and proves the
// row-level security, the server functions and the server-side scoring.
// Every check is an assertion; any failure exits 1.
//   DATABASE_URL=postgres://postgres@localhost:5432/postgres node scripts/db/test-db.mjs
// Default: local socket /tmp, port 54329 (see docs/mobile-readiness/round-12/STATUS_HE.md).
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const require = createRequire(import.meta.url);
const ADMIN_URL = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:54329/postgres?host=/tmp';
const DB = 'mitzvot_test';

const failures = [];
const passed = [];
const check = (cond, name, detail = '') => (cond ? passed.push(name) : failures.push(`${name}${detail ? ` – ${detail}` : ''}`));

// --- app code (TypeScript) for parity: the same events and the same scoring as the client
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText, f);
const { createFreshState, reducer } = require('../../src/store/state.ts');
const { createEventPayload, voidEventPayload } = require('../../src/sync/outbox.ts');
const { scoreLogs } = require('../../src/lib/metrics.ts');

// --- fresh database
const admin = new pg.Client({ connectionString: ADMIN_URL });
await admin.connect();
await admin.query(`drop database if exists ${DB} with (force)`);
await admin.query(`create database ${DB}`);
await admin.end();
const url = new URL(ADMIN_URL);
url.pathname = `/${DB}`;
const db = new pg.Client({ connectionString: url.toString() });
await db.connect();
// As on Supabase: extensions are on the search path, not in public.
await db.query('set search_path = "$user", public, extensions');

const roles = await db.query("select 1 from pg_roles where rolname = 'authenticated'");
if (roles.rowCount === 0) await db.query(readFileSync('supabase/tests/auth-stub.sql', 'utf8'));
else {
  // roles are cluster-wide: only the schema part of the stub is needed again
  await db.query(readFileSync('supabase/tests/auth-stub.sql', 'utf8').split('\n').filter((l) => !/^create role/.test(l)).join('\n'));
}
for (const f of readdirSync('supabase/migrations').sort()) {
  try {
    await db.query(readFileSync(`supabase/migrations/${f}`, 'utf8'));
    passed.push(`migration ${f}`);
  } catch (e) {
    failures.push(`migration ${f}: ${e.message}`);
  }
}

// Fault injection (proves the tests catch regressions): DB_FAULT=<file.sql> is applied after the migrations.
if (process.env.DB_FAULT) await db.query(readFileSync(process.env.DB_FAULT, 'utf8'));

// --- helpers: run as a given user (or anon) inside a transaction, like a PostgREST request
async function as(uid, sql, params = []) {
  await db.query('begin');
  try {
    await db.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'anon' })]);
    const r = await db.query(sql, params);
    await db.query('commit');
    return { rows: r.rows, count: r.rowCount, error: null };
  } catch (e) {
    await db.query('rollback');
    return { rows: [], count: 0, error: e.message };
  }
}
const newUser = async () => {
  const id = randomUUID();
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(0, 8)}@test.invalid`]);
  return id;
};
const NOW = Date.UTC(2026, 10, 24, 10);
const eventsFrom = (state, inst) =>
  state.logs.map((l) => ({ eventId: l.id, operation: 'create', payload: JSON.parse(createEventPayload(l, inst)) }));
const submit = (uid, events) => as(uid, 'select * from public.submit_events($1::jsonb)', [JSON.stringify(events)]);

try {
  // 1. RLS on every exposed table
  const noRls = await db.query("select tablename from pg_tables where schemaname = 'public' and not rowsecurity");
  check(noRls.rowCount === 0, '1: row-level security on every public table', noRls.rows.map((r) => r.tablename).join(','));

  const A = await newUser();
  const B = await newUser();
  const C = await newUser();

  // 2. Profiles: created automatically, private
  check((await as(A, 'select * from public.profiles')).rows.length === 1, '2: A sees exactly one profile (own)');
  check((await as(A, 'select * from public.profiles where user_id = $1', [B])).rows.length === 0, '2: A cannot read B profile');
  check((await as(A, "update public.profiles set display_name = 'x' where user_id = $1", [B])).count === 0, '2: A cannot change B profile');
  check(/permission denied/.test((await as(A, 'update public.profiles set consent_cloud_backup = true')).error ?? ''), '2: consent cannot be set by a direct update');
  check(/permission denied/.test((await as(A, 'delete from public.profiles')).error ?? ''), '2: profiles cannot be deleted directly');
  check((await as(null, 'select * from public.profiles')).error !== null || (await as(null, 'select * from public.profiles')).rows.length === 0, '2: anonymous reads nothing');

  // 3. Consent is required before anything is stored
  let s = createFreshState(NOW);
  for (let i = 0; i < 3; i += 1) s = reducer(s, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: NOW + i, dateKey: '2026-11-24' } });
  s = reducer(s, { type: 'addAction', payload: { key: 'shacharit', minyan: true, onTime: true, now: NOW, dateKey: '2026-11-24' } });
  const evA = eventsFrom(s, 'device-a1');
  check(/consent_required/.test((await submit(A, evA)).error ?? ''), '3: submit without consent is refused');
  await as(A, 'select public.set_consent(true, false)');
  const r1 = await submit(A, evA);
  check(r1.rows.length === 4 && r1.rows.every((r) => r.outcome === 'accepted'), '3: with consent, 4 events accepted', JSON.stringify(r1.rows) + (r1.error ?? ''));

  // 4. Idempotency and cross-user safety
  const r2 = await submit(A, evA);
  check(r2.rows.every((r) => r.outcome === 'duplicate'), '4: resending after a lost response = duplicate, not a second copy');
  await as(B, 'select public.set_consent(true, false)');
  const r3 = await submit(B, [evA[0]]);
  check(r3.rows[0]?.outcome === 'rejected' && r3.rows[0]?.reason === 'conflict', '4: B cannot submit (or overwrite) A\'s event id');
  check((await db.query('select count(*)::int n from public.activity_events where user_id = $1', [A])).rows[0].n === 4, '4: exactly 4 events stored for A');

  // 5. Privacy at the server too
  let p = createFreshState(NOW);
  for (const key of ['speechPractice', 'charity', 'matanotLaevyonim', 'personalHabit', 'cleanSpeech', 'visitSick']) {
    p = reducer(p, { type: 'addAction', payload: { key, now: NOW, dateKey: '2026-11-24' } });
  }
  const r5 = await submit(A, eventsFrom(p, 'device-a1'));
  check(r5.rows.length === 6 && r5.rows.every((r) => r.outcome === 'rejected' && r.reason === 'private_action'), '5: private actions rejected by the server', JSON.stringify(r5.rows));
  const v1 = { ...evA[0], eventId: 'log-legacy-v1-0001', payload: { ...evA[0].payload, schemaVersion: 1 } };
  check((await submit(A, [v1])).rows[0]?.reason === 'invalid', '5: old schema v1 payloads (with city) rejected');

  // 6. No direct writes; isolation of reads
  check(/permission denied/.test((await as(A, "insert into public.activity_events (event_id, user_id, installation_id, schema_version, operation, payload) values ('log-direct-0001', $1, 'x', 2, 'create', '{}')", [A])).error ?? ''), '6: no direct insert into events');
  check(/permission denied/.test((await as(A, 'delete from public.activity_events')).error ?? ''), '6: events cannot be deleted directly');
  check(/permission denied/.test((await as(A, "update public.activity_events set action_type = 'x'")).error ?? ''), '6: events cannot be changed directly');
  check((await as(B, 'select * from public.activity_events')).rows.length === 0, '6: B reads none of A\'s events');
  check((await as(B, 'select * from public.pull_events(0)')).rows.length === 0, '6: B pulls none of A\'s events');
  check(/permission denied/.test((await as(A, "insert into public.daily_scores values ($1, '2026-11-24', 99999, 0)", [A])).error ?? ''), '6: a client cannot set its own score');
  check(/permission denied/.test((await as(A, 'update public.daily_scores set points = 99999')).error ?? ''), '6: a client cannot change its score');

  // 7. Server score = client score (same rules, same events)
  const serverScore = (await as(A, "select points from public.daily_scores where local_date = '2026-11-24'")).rows[0]?.points;
  const clientScore = scoreLogs(s.logs, s.goalHistory).byDay.get('2026-11-24');
  check(serverScore === clientScore, '7: server-side score equals the client engine', `${serverScore} vs ${clientScore}`);
  let big = createFreshState(NOW);
  for (let i = 0; i < 101; i += 1) big = reducer(big, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: NOW + 1000 + i, dateKey: '2026-11-25' } });
  for (let i = 0; i < 4; i += 1) big = reducer(big, { type: 'addAction', payload: { key: 'chesed', now: NOW + 2000 + i, dateKey: '2026-11-25' } });
  const bigEvents = eventsFrom(big, 'device-a1');
  for (let i = 0; i < bigEvents.length; i += 50) await submit(A, bigEvents.slice(i, i + 50));
  const sv = (await as(A, "select points from public.daily_scores where local_date = '2026-11-25'")).rows[0]?.points;
  const cv = scoreLogs(big.logs, big.goalHistory).byDay.get('2026-11-25');
  check(sv === cv && sv === 101 * 2 + 30 + 4 * 15, '7: 101 blessings (+ goal bonus) + 4 chesed – server equals client (292)', `${sv} vs ${cv}`);

  // 8. Second device: the same account, a void (deletion) and a correction
  const voidOf = (target, inst) => ({ eventId: `void:${target}`, operation: 'void', targetEventId: target, payload: JSON.parse(voidEventPayload(`void:${target}`, target, inst, NOW + 5000)) });
  check((await submit(A, [voidOf(evA[0].eventId, 'device-a2')])).rows[0]?.outcome === 'accepted', '8: device 2 deletes an entry made on device 1 (void)');
  check((await submit(A, [voidOf(evA[0].eventId, 'device-a1')])).rows[0]?.outcome === 'duplicate', '8: the same entry deleted on both devices – second deletion is a duplicate');
  const pulled = (await as(A, 'select event_id, operation, seq from public.pull_events(0)')).rows;
  check(pulled.some((e) => e.operation === 'void'), '8: device 1 pulls the deletion');
  const afterVoid = reducer(s, { type: 'removeLog', payload: { id: evA[0].eventId } });
  const expected = scoreLogs(afterVoid.logs, afterVoid.goalHistory).byDay.get('2026-11-24') ?? 0;
  const got = (await as(A, "select points from public.daily_scores where local_date = '2026-11-24'")).rows[0]?.points;
  check(got === expected && got < clientScore, '8: score recomputed after the deletion – equals the client engine', `${got} vs ${expected}`);
  const cursor = pulled.at(-1).seq;
  check((await as(A, 'select * from public.pull_events($1)', [cursor])).rows.length === 0, '8: cursor – nothing new after the last seq');
  check((await submit(B, [voidOf(evA[1].eventId, 'device-b1')])).rows[0]?.reason === 'unknown_target', '8: B cannot delete A\'s entry');
  const wrongVoidId = { ...voidOf(evA[1].eventId, 'device-a1'), eventId: 'log-void-random-0001' };
  wrongVoidId.payload.eventId = wrongVoidId.eventId;
  check((await submit(A, [wrongVoidId])).rows[0]?.reason === 'invalid_id', '8: a deletion must carry the deterministic id void:<target>');

  // 9. Limits
  check(/bad_batch/.test((await submit(A, Array.from({ length: 101 }, () => evA[1]))).error ?? ''), '9: more than 100 events in one request refused');
  await db.query("update public.rate_counters set hits = 999 where user_id = $1 and bucket = 'submit'", [A]);
  check(/rate_limited/.test((await submit(A, [evA[1], evA[2]])).error ?? ''), '9: hourly rate limit enforced');
  check(/permission denied/.test((await as(null, "select * from public.submit_events('[]')")).error ?? ''), '9: anonymous cannot call submit_events');
  check(/permission denied/.test((await as(A, "select public.recompute_daily_score($1, '2026-11-24')", [B])).error ?? ''), '9: internal scoring function not callable by clients');

  // 10. Export
  const ex = (await as(A, 'select public.export_my_data() as d')).rows[0]?.d;
  check(ex && ex.profile.user_id === A && ex.events.every((e) => e.user_id === A), '10: export contains only the user\'s own data');

  // 11. Social (foundation): consent on the server, invitations only, blocking wins, verified sharing
  const rpc1 = async (uid, sql, params = []) => (await as(uid, sql, params));
  const val = async (uid, sql, params = []) => { const r = await as(uid, sql, params); return r.error ?? Object.values(r.rows[0] ?? {})[0]; };
  // B needs social consent for everything social; A does not have it yet.
  await as(B, 'select public.set_consent(true, true)');
  await as(A, "insert into public.social_profiles (user_id, handle, display_name) values ($1, 'user_a', 'A')", [A]);
  await as(B, "insert into public.social_profiles (user_id, handle, display_name, visible) values ($1, 'user_b', 'B', true)", [B]);
  check(/consent_required/.test(await val(A, 'select public.create_invite()')), '11: no social consent – cannot invite');
  check(/permission denied/.test((await as(A, 'insert into public.friendships (requester, addressee) values ($1, $2)', [A, B])).error ?? ''), '11: friendships cannot be created directly (only by invitation)');
  check(/permission denied/.test((await as(A, 'insert into public.invites (inviter) values ($1)', [A])).error ?? ''), '11: invitations cannot be inserted directly');
  const code = await val(B, 'select public.create_invite()');
  check(/^[0-9a-f]{24}$/.test(code), '11: B (with consent) creates a single-use invitation', String(code));
  check(/consent_required/.test(await val(A, 'select public.redeem_invite($1)', [code])), '11: A without social consent cannot redeem');
  await as(A, 'select public.set_consent(true, true)');
  check((await val(C, 'select public.set_consent(false, true)')) !== undefined && (await val(C, 'select public.redeem_invite($1)', ['0'.repeat(24)])) === 'invalid', '11: a wrong code gives the generic answer');
  check((await val(A, 'select public.redeem_invite($1)', [code])) === 'ok', '11: A redeems – A and B are friends');
  check((await val(C, 'select public.redeem_invite($1)', [code])) === 'invalid', '11: an invitation works only once');
  check((await as(B, 'select * from public.social_profiles where user_id = $1', [A])).rows.length === 0, '11: friend does not see a profile that is not visible');
  check((await as(A, 'select * from public.social_profiles where user_id = $1', [B])).rows.length === 1, '11: friend sees a visible social profile');
  check((await as(C, 'select * from public.social_profiles where user_id = $1', [B])).rows.length === 0, '11: a stranger sees nothing');
  const expired = await val(B, 'select public.create_invite()');
  await db.query("update public.invites set expires_at = now() - interval '1 minute' where code = $1", [expired]);
  check((await val(C, 'select public.redeem_invite($1)', [expired])) === 'invalid', '11: an expired invitation is refused');
  // Sharing: only achievements the server can verify from backed-up events.
  check(/permission denied/.test((await as(B, "insert into public.shared_achievements (user_id, achievement_id) values ($1, 'A07')", [B])).error ?? ''), '11: achievements cannot be inserted directly');
  check((await val(B, "select public.share_achievement('A07')")) === 'not_earned', '11: an achievement not earned on the server cannot be shared');
  check((await val(B, "select public.share_achievement('A01')")) === 'not_verifiable', '11: an achievement the server cannot verify cannot be shared');
  let bl = createFreshState(NOW);
  for (let i = 0; i < 100; i += 1) bl = reducer(bl, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: NOW + 3000 + i, dateKey: '2026-11-23' } });
  const blEvents = eventsFrom(bl, 'device-b1');
  await submit(B, blEvents.slice(0, 100));
  check((await val(B, "select public.share_achievement('A07')")) === 'shared', '11: 100 blessings in a day on the server – A07 can be shared');
  const sh = (await as(B, "select id from public.shared_achievements where achievement_id = 'A07'")).rows[0]?.id;
  check((await as(A, 'select * from public.shared_achievements where id = $1', [sh])).rows.length === 1, '11: a friend sees the shared achievement');
  check((await val(A, 'select public.give_kudos($1)', [sh])) === 'ok', '11: a friend can give "יישר כוח"');
  check((await val(C, 'select public.give_kudos($1)', [sh])) === 'unavailable', '11: a stranger cannot');
  check(/permission denied/.test((await as(C, 'insert into public.kudos (from_user, shared_id) values ($1, $2)', [C, sh])).error ?? ''), '11: kudos cannot be inserted directly');
  // Visibility and consent: hiding the profile or withdrawing consent hides shared achievements too.
  await as(B, 'update public.social_profiles set visible = false where user_id = $1', [B]);
  check((await as(A, 'select * from public.shared_achievements where id = $1', [sh])).rows.length === 0, '11: profile hidden – shared achievements hidden');
  await as(B, 'update public.social_profiles set visible = true where user_id = $1', [B]);
  await as(B, 'select public.set_consent(true, false)');
  check((await as(A, 'select * from public.shared_achievements where id = $1', [sh])).rows.length === 0, '11: social consent withdrawn – shared achievements hidden');
  check((await as(B, 'select visible from public.social_profiles where user_id = $1', [B])).rows[0]?.visible === false, '11: and the profile does not become visible again by itself');
  check(/consent_required/.test(await val(B, "select public.share_achievement('A07')")), '11: without social consent nothing can be shared');
  await as(B, 'select public.set_consent(true, true)');
  await as(B, 'update public.social_profiles set visible = true where user_id = $1', [B]);
  check((await as(A, 'select * from public.shared_achievements where id = $1', [sh])).rows.length === 1, '11: after a new consent and visibility, visible again');
  // Blocking wins: friendship, feed, kudos, groups.
  const g = (await as(B, "insert into public.groups (name, owner) values ('g', $1) returning id", [B])).rows[0]?.id;
  check(g && (await as(C, 'select * from public.groups where id = $1', [g])).rows.length === 0, '11: non-members cannot see a group');
  check(/permission denied/.test((await as(C, 'insert into public.group_members (group_id, user_id) values ($1, $2)', [g, C])).error ?? ''), '11: nobody joins a group directly');
  const D = await newUser();
  check(/row-level security|violates/.test((await as(D, "insert into public.groups (name, owner) values ('x', $1)", [D])).error ?? ''), '11: no social consent – cannot create a group');
  await db.query('insert into public.group_members (group_id, user_id) values ($1, $2), ($1, $3)', [g, A, B]);
  check((await as(A, 'select user_id from public.group_members where group_id = $1', [g])).rows.length === 2, '11: members see each other');
  await as(B, 'select public.block_user($1)', [A]);
  check((await as(A, 'select * from public.social_profiles where user_id = $1', [B])).rows.length === 0, '11: after a block, the profile is not visible');
  check((await as(A, 'select * from public.shared_achievements where user_id = $1', [B])).rows.length === 0, '11: after a block, shared achievements hidden');
  check((await db.query('select count(*)::int n from public.friendships where (requester = $1 and addressee = $2) or (requester = $2 and addressee = $1)', [A, B])).rows[0].n === 0, '11: a block ends the friendship');
  check((await db.query('select count(*)::int n from public.kudos where from_user = $1', [A])).rows[0].n === 0, '11: and removes the kudos');
  check((await as(A, 'select user_id from public.group_members where group_id = $1', [g])).rows.every((r) => r.user_id !== B), '11: in a shared group, the blocked member is not visible');
  check((await val(A, 'select public.give_kudos($1)', [sh])) === 'unavailable', '11: no kudos across a block');
  const code2 = await val(B, 'select public.create_invite()');
  check((await val(A, 'select public.redeem_invite($1)', [code2])) === 'invalid', '11: an invitation cannot get around a block');
  check((await as(A, 'select * from public.blocks')).rows.length === 0, '11: A cannot see that B blocked them');
  check((await val(B, 'select public.block_user($1)', ['00000000-0000-4000-8000-000000000000'])) !== undefined, '11: blocking an unknown id reveals nothing (no error)');
  await as(A, "select public.submit_report('profile', $1, 'spam', null, $2)", [C, C]);
  check((await as(C, 'select * from public.reports')).rows.length === 0, '11: the reported user cannot read reports');
  check(/permission denied/.test((await as(A, "insert into public.reports (reporter, target_kind, target_id, reason) values ($1, 'profile', 'x', 'spam')", [A])).error ?? ''), '11: reports only through the rate-limited function');
  // Helpers are not reachable through the API (schema "private" is not exposed).
  const helpers = (await db.query("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname in ('are_friends', 'is_blocked_between', 'is_group_member', 'blocked_between', 'friends')")).rows;
  check(helpers.length === 0, '11: no relationship helper in the exposed schema', JSON.stringify(helpers));

  // 12. Revoking consent: stops uploads; optional deletion of cloud copies
  await as(B, 'select public.set_consent(false, false, true)');
  check(/consent_required/.test((await submit(B, [evA[1]])).error ?? ''), '12: after revoking consent, uploads are refused');

  // 13. Account deletion: everything gone; an old offline device cannot recreate it
  await as(A, 'select public.delete_my_account()');
  check((await db.query('select count(*)::int n from public.activity_events where user_id = $1', [A])).rows[0].n === 0, '13: account deletion removes all events');
  check((await db.query('select count(*)::int n from public.daily_scores where user_id = $1', [A])).rows[0].n === 0, '13: and all scores');
  check((await db.query('select count(*)::int n from public.friendships where $1 in (requester, addressee)', [A])).rows[0].n === 0, '13: and friendships');
  check(/account_deleted/.test((await submit(A, evA)).error ?? ''), '13: an old device with the old token cannot resurrect the account');
  // 14. Privileges audit – against Supabase's defaults (the stub grants ALL to anon/authenticated)
  const anonTables = (await db.query("select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))")).rows;
  check(anonTables.length === 0, '14: the anonymous role has no access to any table', JSON.stringify(anonTables));
  const fnPriv = async (role) => (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('${role}', p.oid, 'execute') order by 1`)).rows.map((r) => r.proname);
  check((await fnPriv('anon')).length === 0, '14: the anonymous role can call no function', (await fnPriv('anon')).join(','));
  // + learning together: create / preview / join an invitation, read, cheer, leave, another round.
  const API = ['accept_friend_invite', 'add_group_invite', 'backup_from_now', 'backup_state', 'block_user', 'cheer_together', 'create_challenge_invite', 'create_friend_invite', 'create_group_challenge', 'create_invite', 'delete_my_account', 'enable_social_backup', 'export_my_data', 'get_blessing_goals', 'give_kudos', 'give_learning_kudos', 'join_challenge_invite', 'leaderboard', 'leave_together', 'mark_cheers_seen', 'mark_participation', 'my_blocks', 'my_cheers', 'my_friends', 'my_together', 'preview_challenge_invite', 'preview_invite', 'pull_events', 'redeem_invite', 'rematch_together', 'remove_friend', 'set_backup_scope', 'set_blessing_goals', 'set_consent', 'set_leaderboard', 'set_share_learning', 'share_achievement', 'start_group_challenge', 'submit_events', 'submit_report', 'together_progress', 'unblock_user'];
  check(JSON.stringify(await fnPriv('authenticated')) === JSON.stringify(API), '14: signed-in users can call exactly the API functions', (await fnPriv('authenticated')).join(','));
  const writes = (await db.query("select c.relname || ':' || string_agg(p, ',' order by p) w from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['INSERT','UPDATE','DELETE']) p where n.nspname = 'public' and c.relkind = 'r' and (has_table_privilege('authenticated', c.oid, p) or (p <> 'DELETE' and has_any_column_privilege('authenticated', c.oid, p))) group by c.relname order by 1")).rows.map((r) => r.w);
  const WRITES = ['blocks:DELETE', 'friendships:DELETE', 'group_members:DELETE', 'groups:DELETE,INSERT,UPDATE', 'invites:DELETE', 'kudos:DELETE', 'profiles:UPDATE', 'shared_achievements:DELETE', 'social_profiles:DELETE,INSERT,UPDATE'];
  check(JSON.stringify(writes) === JSON.stringify(WRITES), '14: direct writes exist only where intended (no events, scores, consent, rules)', writes.join(' '));
  const cols = (await db.query("select column_name from information_schema.column_privileges where grantee = 'authenticated' and table_name = 'profiles' and privilege_type = 'UPDATE' order by 1")).rows.map((r) => r.column_name);
  check(JSON.stringify(cols) === '["display_name"]', '14: on the private profile only the display name can be changed', cols.join(','));

  // 15. Malformed events: allow-list of fields, types, dates, ids
  const E = await newUser();
  await as(E, 'select public.set_consent(true, false)');
  let m = createFreshState(NOW);
  m = reducer(m, { type: 'addAction', payload: { key: 'chesed', now: NOW, dateKey: '2026-11-24' } });
  const good = eventsFrom(m, 'device-e1')[0];
  const variant = (id, change) => {
    const ev = JSON.parse(JSON.stringify(good));
    ev.eventId = id;
    ev.payload.eventId = id;
    change(ev);
    return ev;
  };
  const cases = [
    ['private field on an allowed action', variant('log-mal-0001', (e) => { e.payload.note = 'גבאי – פרטי'; }), 'unexpected_field'],
    ['city in the calendar context', variant('log-mal-0002', (e) => { e.payload.calendarContext = { tzid: 'Asia/Jerusalem', il: true, cityId: 'bnei-brak' }; }), 'unexpected_field'],
    ['a time that is not a UTC timestamp', variant('log-mal-0003', (e) => { e.payload.occurredAtUtc = 'yesterday'; }), 'invalid_time'],
    ['a time in the future', variant('log-mal-0004', (e) => { e.payload.occurredAtUtc = new Date(Date.now() + 10 * 86400000).toISOString(); }), 'invalid_time'],
    ['a local date far from the time', variant('log-mal-0005', (e) => { e.payload.localDate = '2026-10-01'; }), 'invalid_date'],
    ['a flag of the wrong type', variant('log-mal-0006', (e) => { e.payload.minyan = 'yes'; }), 'invalid_flag'],
    ['an unknown rules version', variant('log-mal-0007', (e) => { e.payload.rulesVersion = 'score-99'; }), 'unknown_rules'],
    ['no rules version (legacy entry)', variant('log-mal-0008', (e) => { delete e.payload.rulesVersion; }), 'unknown_rules'],
    ['payload id differs from the envelope', variant('log-mal-0009', (e) => { e.payload.eventId = 'log-other-0009'; }), 'mismatch'],
    ['a reference that is too long', variant('log-mal-0010', (e) => { e.payload.refId = 'x'.repeat(300); }), 'invalid_ref'],
    ['a bundle on an action that is not a blessing', variant('log-mal-0011', (e) => { e.payload.bundleOf = 'log-src-0001'; }), 'invalid_bundle'],
    ['an oversized payload', variant('log-mal-0012', (e) => { e.payload.junk = 'x'.repeat(3000); }), 'too_large'],
    ['a quantity other than 1', variant('log-mal-0013', (e) => { e.payload.quantity = 5; }), 'invalid_quantity'],
    ['schema version as text', variant('log-mal-0014', (e) => { e.payload.schemaVersion = '2'; }), 'invalid'],
    ['an id with forbidden characters', variant("log-mal-0015'; drop table x;--", () => undefined), 'invalid'],
    ['a void with an extra field', { eventId: `void:${good.eventId}`, operation: 'void', targetEventId: good.eventId, payload: { ...JSON.parse(voidEventPayload(`void:${good.eventId}`, good.eventId, 'device-e1', NOW)), reason: 'x' } }, 'unexpected_field'],
  ];
  const res = await submit(E, [...cases.map((c) => c[1]), 'not an object', good]);
  check(res.error === null && res.rows.length === cases.length + 2, '15: a batch with malformed items is answered item by item (no crash)', res.error ?? String(res.rows.length));
  cases.forEach(([name, , reason], i) => check(res.rows[i]?.outcome === 'rejected' && res.rows[i]?.reason === reason, `15: refused – ${name}`, JSON.stringify(res.rows[i])));
  check(res.rows[cases.length]?.reason === 'invalid', '15: refused – an element that is not an object');
  check(res.rows.at(-1)?.outcome === 'accepted', '15: the valid event in the same batch is accepted');
  check((await db.query('select count(*)::int n from public.activity_events where user_id = $1', [E])).rows[0].n === 1, '15: nothing malformed was stored');
  const stored = (await db.query('select payload from public.activity_events where user_id = $1', [E])).rows[0].payload;
  check(Object.keys(stored).every((k) => ['eventId', 'installationId', 'schemaVersion', 'operation', 'actionType', 'quantity', 'occurredAtUtc', 'recordedAtUtc', 'localDate', 'calendarContext', 'rulesVersion', 'onTime', 'category', 'refId', 'minyan', 'backfill', 'contentId', 'contentVersion', 'bundleOf'].includes(k)), '15: the stored payload holds only allowed fields');

  // 16. Server score = client score: goal changes, rules versions, bundles, order, after-the-fact
  const F = await newUser();
  await as(F, 'select public.set_consent(true, false)');
  let f = createFreshState(NOW);
  for (let i = 0; i < 60; i += 1) f = reducer(f, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: Date.UTC(2026, 10, 20, 8) + i * 1000, dateKey: '2026-11-20' } });
  f = reducer(f, { type: 'updateGoals', payload: { blessingGoal: 50 }, dateKey: '2026-11-21' });
  for (let i = 0; i < 60; i += 1) f = reducer(f, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: Date.UTC(2026, 10, 21, 8) + i * 1000, dateKey: '2026-11-21' } });
  // Mixed rules versions on one day, up to the cap.
  for (let i = 0; i < 8; i += 1) f = reducer(f, { type: 'addAction', payload: { key: 'chesed', now: Date.UTC(2026, 10, 22, 8) + i * 1000, dateKey: '2026-11-22' } });
  f = { ...f, logs: f.logs.map((l, i) => (l.dateKey === '2026-11-22' && i % 2 === 0 ? { ...l, rules: 'score-2' } : l)) };
  // Order: two once-a-day prayers at the same moment; ids differ only in letter case.
  const t0 = Date.UTC(2026, 10, 22, 6);
  const tmpl = reducer(createFreshState(NOW), { type: 'addAction', payload: { key: 'shacharit', now: t0, dateKey: '2026-11-22' } }).logs[0];
  f = { ...f, logs: [{ ...tmpl, id: 'log-a-order', minyan: true }, { ...tmpl, id: 'log-B-order' }, ...f.logs] };
  // A prayer with a confirmed blessing bundle.
  f = reducer(f, { type: 'addAction', payload: { key: 'birkatHamazon', now: Date.UTC(2026, 10, 23, 12), dateKey: '2026-11-23' } });
  const src = f.logs.find((l) => l.actionKey === 'birkatHamazon');
  f = src ? reducer(f, { type: 'setBlessingBundle', payload: { sourceLogId: src.id, count: 5, now: Date.UTC(2026, 10, 23, 12, 1) } }) : f;
  // After-the-fact entry for an earlier day.
  f = reducer(f, { type: 'addAction', payload: { key: 'kiddush', backfill: true, now: Date.UTC(2026, 10, 23, 19), dateKey: '2026-11-21' } });
  const fGoals = f.goalHistory.map((x) => ({ from: x.from, blessingGoal: x.blessingGoal }));
  check((await as(F, 'select public.set_blessing_goals($1::jsonb, 0)', [JSON.stringify(fGoals)])).error === null, '16: goal history accepted');
  const fEvents = eventsFrom(f, 'device-f1');
  for (let i = 0; i < fEvents.length; i += 100) await submit(F, fEvents.slice(i, i + 100));
  const parity = async (state, label) => {
    const client = scoreLogs(state.logs, state.goalHistory).byDay;
    const server = new Map((await as(F, 'select local_date::text d, points from public.daily_scores')).rows.map((r) => [r.d, r.points]));
    const days = [...new Set([...client.keys(), ...server.keys()])].sort();
    const diff = days.filter((d) => (client.get(d) ?? 0) !== (server.get(d) ?? 0)).map((d) => `${d}: client ${client.get(d) ?? 0} / server ${server.get(d) ?? 0}`);
    check(diff.length === 0 && days.length > 0, `16: ${label}`, diff.join('; '));
  };
  await parity(f, 'every day equals the client engine (goal change, mixed versions, order, bundle, after-the-fact)');
  // A deletion on the day before the goal change is rescored with THAT day's goal (100), not today's.
  const oneBlessing = f.logs.find((l) => l.dateKey === '2026-11-20' && l.actionKey === 'blessing');
  const f2 = reducer(f, { type: 'removeLog', payload: { id: oneBlessing.id } });
  await submit(F, [voidOf(oneBlessing.id, 'device-f1')]);
  await parity(f2, 'after a deletion on an old day – scored with the goal in force on that day');
  // The bundle is reduced: the removed blessings become deletions.
  const f3 = src ? reducer(f2, { type: 'setBlessingBundle', payload: { sourceLogId: src.id, count: 2, now: Date.UTC(2026, 10, 23, 12, 2) } }) : f2;
  const gone = f2.logs.filter((l) => !f3.logs.some((x) => x.id === l.id));
  await submit(F, gone.map((l) => voidOf(l.id, 'device-f1')));
  await parity(f3, 'after the bundle was reduced from 5 to 2');
  // The goal is changed again (for today on): history only, old days do not move.
  const f4 = reducer(f3, { type: 'updateGoals', payload: { blessingGoal: 200 }, dateKey: '2026-11-24' });
  await as(F, 'select public.set_blessing_goals($1::jsonb, 1)', [JSON.stringify(f4.goalHistory.map((x) => ({ from: x.from, blessingGoal: x.blessingGoal })))]);
  await parity(f4, 'a new goal does not change the score of earlier days');
  check(/bad_goal/.test((await as(F, "select public.set_blessing_goals('[{\"from\":\"2026-11-01\",\"blessingGoal\":5000}]'::jsonb, 2)")).error ?? ''), '16: an impossible goal is refused');

  // 17. Concurrency: one account's uploads, consent changes and deletion are serialized
  const session = async () => {
    const c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
    await c.query('set search_path = "$user", public, extensions');
    return c;
  };
  const begin = async (c, uid) => {
    await c.query('begin');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]);
  };
  const G = await newUser();
  await as(G, 'select public.set_consent(true, false)');
  let gs = createFreshState(NOW);
  for (let i = 0; i < 2; i += 1) gs = reducer(gs, { type: 'addAction', payload: { key: 'chesed', now: NOW + i * 1000, dateKey: '2026-11-24' } });
  const [g1, g2] = eventsFrom(gs, 'device-g1');
  const c1 = await session();
  const c2 = await session();
  // (a) Upload of device 1 in flight; device 2 uploads at the same time → waits, then gets the higher seq.
  await begin(c1, G);
  await c1.query('select * from public.submit_events($1::jsonb)', [JSON.stringify([g1])]);
  await begin(c2, G);
  let done2 = false;
  const p2 = c2.query('select * from public.submit_events($1::jsonb)', [JSON.stringify([g2])]).then((r) => { done2 = true; return r; });
  await new Promise((r) => setTimeout(r, 400));
  check(!done2, '17: a second upload of the same account waits for the first');
  check((await as(G, 'select * from public.pull_events(0)')).rows.length === 0, '17: nothing uncommitted is visible to a pull');
  await c1.query('commit');
  await p2;
  await c2.query('commit');
  const seqs = (await as(G, 'select event_id, seq from public.pull_events(0)')).rows;
  check(seqs.length === 2 && seqs[0].event_id === g1.eventId && seqs[1].seq > seqs[0].seq, '17: commit order = seq order – a cursor cannot skip an event', JSON.stringify(seqs));
  // (b) Consent revoked while an upload waits → the upload is refused, nothing stored.
  let gs2 = reducer(gs, { type: 'addAction', payload: { key: 'chesed', now: NOW + 5000, dateKey: '2026-11-24' } });
  const g3 = eventsFrom(gs2, 'device-g2').find((e) => e.eventId === gs2.logs[0].id);
  await begin(c1, G);
  await c1.query('select public.set_consent(false, false)');
  await begin(c2, G);
  const p3 = c2.query('select * from public.submit_events($1::jsonb)', [JSON.stringify([g3])]).then(() => null, (e) => e.message);
  await new Promise((r) => setTimeout(r, 300));
  await c1.query('commit');
  const err3 = await p3;
  await c2.query('rollback');
  check(/consent_required/.test(err3 ?? ''), '17: consent revoked during an upload – the upload is refused', String(err3));
  check((await db.query('select count(*)::int n from public.activity_events where user_id = $1', [G])).rows[0].n === 2, '17: and nothing of it was stored');
  // (c) Account deleted while an upload waits → refused, nothing recreated.
  await as(G, 'select public.set_consent(true, false)');
  await begin(c1, G);
  await c1.query('select public.delete_my_account()');
  await begin(c2, G);
  const p4 = c2.query('select * from public.submit_events($1::jsonb)', [JSON.stringify([g3])]).then(() => null, (e) => e.message);
  await new Promise((r) => setTimeout(r, 300));
  await c1.query('commit');
  const err4 = await p4;
  await c2.query('rollback');
  check(/account_deleted/.test(err4 ?? ''), '17: account deleted during an upload – the upload is refused', String(err4));
  check((await db.query('select count(*)::int n from public.activity_events where user_id = $1', [G])).rows[0].n === 0, '17: and the deleted account has no events');
  check(/account_deleted/.test((await as(G, 'select * from public.pull_events(0)')).error ?? ''), '17: a pull after deletion reports the deletion');

  // 18. Backup generation (round 13, review B1): the server enforces the user's choice for every device
  const H = await newUser();
  await as(H, 'select public.set_consent(true, false)');
  let hs = reducer(createFreshState(NOW), { type: 'addAction', payload: { key: 'shacharit', now: NOW, dateKey: '2026-11-24' } });
  const h1 = eventsFrom(hs, 'device-h1');
  const state = async () => (await as(H, 'select public.backup_state() s')).rows[0]?.s;
  const st1 = await state();
  check(st1?.epoch === 1 && st1.floor === null && st1.decisionPending === false, '18: a new account: generation 1, no floor, nothing to decide', JSON.stringify(st1));
  check((await submit(H, h1)).rows[0]?.outcome === 'accepted', '18: generation 1: an upload of a client from before round 13 (no epoch) is accepted');
  await as(H, 'select public.set_consent(false, false, true)');
  await as(H, 'select public.set_consent(true, false)');
  const st2 = await state();
  check(st2?.epoch === 2 && st2.decisionPending === true, '18: deleting the cloud copy starts generation 2 and waits for the choice', JSON.stringify(st2));
  check(/backup_decision_required/.test((await as(H, 'select * from public.submit_events($1::jsonb, 2)', [JSON.stringify(h1)])).error ?? ''), '18: while the choice is open, nothing is accepted from any device');
  check(/backup_epoch_changed/.test((await as(H, 'select public.set_backup_scope(1, true)')).error ?? ''), '18: an answer for an older generation is refused');
  const st3 = (await as(H, 'select public.set_backup_scope(2, false) s')).rows[0]?.s;
  check(st3?.floor !== null && st3?.decisionPending === false, '18: "only from now" sets the floor', JSON.stringify(st3));
  const st4 = (await as(H, 'select public.set_backup_scope(2, true) s')).rows[0]?.s;
  check(st4?.floor === st3?.floor, '18: a late answer from another device does not change the decision', JSON.stringify(st4));
  check(/backup_epoch_changed/.test((await submit(H, h1)).error ?? ''), '18: a device still on the old generation (offline during the deletion) is refused');
  check(/backup_epoch_changed/.test((await as(H, 'select * from public.submit_events($1::jsonb, 1)', [JSON.stringify(h1)])).error ?? ''), '18: naming the old generation explicitly is refused too');
  const old = await as(H, 'select * from public.submit_events($1::jsonb, 2)', [JSON.stringify(h1)]);
  check(old.rows[0]?.outcome === 'rejected' && old.rows[0]?.reason === 'before_backup_floor', '18: an entry recorded before "only from now" is refused, even with the right generation', JSON.stringify(old.rows));
  const later = Date.now() + 1000;
  hs = reducer(hs, { type: 'addAction', payload: { key: 'mincha', now: later, dateKey: new Date(later).toISOString().slice(0, 10) } });
  const fresh = eventsFrom(hs, 'device-h1').filter((e) => e.eventId === hs.logs[0].id);
  check((await as(H, 'select * from public.submit_events($1::jsonb, 2)', [JSON.stringify(fresh)])).rows[0]?.outcome === 'accepted', '18: an entry recorded after the choice is backed up');
  await as(H, 'select public.set_consent(false, false, true)');
  await as(H, 'select public.set_consent(true, false)');
  check((await as(H, 'select public.set_backup_scope(3, true) s')).rows[0]?.s?.floor === null, '18: "all history" has no floor');
  check((await as(H, 'select * from public.submit_events($1::jsonb, 3)', [JSON.stringify(h1)])).rows[0]?.outcome === 'accepted', '18: "all history": an old entry is accepted again in the new generation');
  check(/permission denied/.test((await as(H, 'update public.profiles set backup_floor = null, backup_epoch = 1, backup_decision_pending = false')).error ?? ''), '18: the generation, the floor and the pending choice cannot be changed directly');
  check(/permission denied/.test((await as(null, 'select public.backup_state()')).error ?? ''), '18: the anonymous role cannot read a backup state');

  // 19. Goal history with a version (round 13, review B2): a stale phone cannot silently undo a change
  const K = await newUser();
  await as(K, 'select public.set_consent(true, false)');
  const goalsOf = async () => (await as(K, 'select public.get_blessing_goals() g')).rows[0]?.g;
  const k0 = await goalsOf();
  check(k0?.version === 0 && k0.goals.length === 0, '19: a new account has no goal history (version 0)', JSON.stringify(k0));
  const a50 = [{ from: '0000-00-00', blessingGoal: 100, setAt: 0 }, { from: '2026-11-24', blessingGoal: 50, setAt: NOW }];
  const b100 = [{ from: '0000-00-00', blessingGoal: 100, setAt: 0 }];
  check((await as(K, 'select public.set_blessing_goals($1::jsonb, 0) v', [JSON.stringify(a50)])).rows[0]?.v === 1, '19: phone A writes on version 0 → version 1');
  check(/goals_conflict/.test((await as(K, 'select public.set_blessing_goals($1::jsonb, 0)', [JSON.stringify(b100)])).error ?? ''), "19: phone B, still on version 0, cannot replace A's change");
  check(/goals_conflict/.test((await as(K, 'select public.set_blessing_goals($1::jsonb, null)', [JSON.stringify(b100)])).error ?? ''), '19: a write without a base version is refused');
  const k1 = await goalsOf();
  check(k1?.version === 1 && k1.goals.some((x) => x.from === '2026-11-24' && x.blessingGoal === 50 && Number(x.setAt) === NOW), "19: the server keeps A's change and the time it was set", JSON.stringify(k1));
  check(k1?.goals[0]?.from === '0000-00-00', '19: the first goal is "since always"', JSON.stringify(k1?.goals[0]));
  const merged = [...a50, { from: '2026-11-26', blessingGoal: 120, setAt: NOW + 1 }];
  check((await as(K, 'select public.set_blessing_goals($1::jsonb, 1) v', [JSON.stringify(merged)])).rows[0]?.v === 2, '19: B writes its merge on version 1 → version 2');
  await as(K, 'select public.set_consent(false, false, true)');
  await as(K, 'select public.set_consent(true, false)');
  const k2 = await goalsOf();
  check(k2?.version === 3 && k2.goals.length === 0, '19: deleting the cloud copy clears the goals and moves the version on', JSON.stringify(k2));

  {
  // 20. Learning together (main decision §4): an invitation, consent and terms, progress from the
  //     backed-up events (one per day, an undo removes it), cheers that do not double, privacy, leaving,
  //     the result after the challenge closes, and another round with the same partner.
  const TA = await newUser();
  const TB = await newUser();
  const TC = await newUser();
  const tg = async (uid, sql, params = []) => (await as(uid, sql, params)).rows[0]?.r;
  const tgErr = async (uid, sql, params = []) => (await as(uid, sql, params)).error ?? '';
  check(/consent_required/.test(await tgErr(TA, "select public.create_challenge_invite('learn-3-of-7') r")), '20: no invitation without social consent');
  for (const u of [TA, TB, TC]) await as(u, 'select public.set_consent(true, true)');
  await as(TA, "update public.profiles set display_name = 'אבי'");
  await as(TB, "update public.profiles set display_name = 'בתיה'");
  check(/bad_definition/.test(await tgErr(TA, "select public.create_challenge_invite('learn-999') r")), '20: only the defined challenge can be created');
  const inv = await tg(TA, "select public.create_challenge_invite('learn-3-of-7', 'Asia/Jerusalem') r");
  check(/^[A-HJ-NP-Z2-9]{8}$/.test(inv?.code ?? ''), '20: an 8-character invitation code', JSON.stringify(inv));
  check((await tg(TC, "select public.preview_challenge_invite('ZZZZZZZZ') r"))?.state === 'invalid', '20: a wrong code shows nothing');
  const pv = await tg(TB, 'select public.preview_challenge_invite($1) r', [inv.code.toLowerCase()]);
  check(pv?.state === 'ok' && pv.inviter === 'אבי' && pv.target === 3 && pv.days === 7, '20: the invitee sees who invites and the terms (code not case sensitive)', JSON.stringify(pv));
  check((await tg(TA, 'select public.preview_challenge_invite($1) r', [inv.code]))?.state === 'invalid', '20: the inviter cannot use the own invitation');
  check((await tg(TB, 'select public.join_challenge_invite($1, false) r', [inv.code]))?.state === 'terms_required', '20: joining needs an explicit yes to the terms');
  await as(TB, 'select public.set_consent(true, false)');
  check(/consent_required/.test(await tgErr(TB, 'select public.join_challenge_invite($1, true) r', [inv.code])), '20: joining needs social consent');
  await as(TB, 'select public.set_consent(true, true)');
  const jn = await tg(TB, 'select public.join_challenge_invite($1, true) r', [inv.code]);
  check(jn?.state === 'joined' && jn.challengeId === inv.challengeId, '20: B joins on purpose', JSON.stringify(jn));
  check((await tg(TC, 'select public.join_challenge_invite($1, true) r', [inv.code]))?.state === 'invalid', '20: a used code lets nobody else in');
  check((await tg(TC, 'select public.together_progress($1) r', [inv.challengeId]))?.state === 'unavailable', '20: C (not invited) sees nothing of the challenge');
  check((await as(TC, 'select * from public.together_members')).error !== null, '20: the challenge tables are not readable directly');
  check((await as(null, 'select public.my_together()')).error !== null, '20: the anonymous role cannot call the challenge functions');

  const tz = 'Asia/Jerusalem';
  const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
  const tt0 = Date.now();
  let sa = reducer(createFreshState(tt0), { type: 'addAction', payload: { key: 'torahStudy', now: tt0, dateKey: dayOf(tt0) } });
  sa = reducer(sa, { type: 'addAction', payload: { key: 'mitzvahStudy', now: tt0 + 1, dateKey: dayOf(tt0), refId: 'emunah' } });
  sa = reducer(sa, { type: 'addAction', payload: { key: 'shacharit', now: tt0 + 2, dateKey: dayOf(tt0) } });
  check((await submit(TA, eventsFrom(sa, 'dev-ta'))).rows.every((r) => r.outcome === 'accepted'), '20: A backs up two learning entries and a prayer');
  const progOf = async (uid, cid = inv.challengeId) => await tg(uid, 'select public.together_progress($1) r', [cid]);
  const memberOf = (p, uid) => p?.members?.find((m) => m.userId === uid);
  let pb = await progOf(TB);
  check(pb?.state === 'active' && pb.startDate === dayOf(tt0) && memberOf(pb, TA)?.days === 1 && memberOf(pb, TB)?.days === 0, '20: B sees A at one learning day (two entries the same day count once; a prayer does not count)', JSON.stringify(pb?.members));
  const voidOfT = (target) => ({ eventId: `void:${target}`, operation: 'void', targetEventId: target, payload: JSON.parse(voidEventPayload(`void:${target}`, target, 'dev-ta', tt0 + 5000)) });
  const studyIds = sa.logs.filter((l) => l.actionKey !== 'shacharit').map((l) => l.id);
  await submit(TA, [voidOfT(studyIds[0])]);
  check(memberOf(await progOf(TB), TA)?.days === 1, '20: undoing one of two entries keeps the day');
  await submit(TA, [voidOfT(studyIds[1])]);
  check(memberOf(await progOf(TB), TA)?.days === 0, '20: undoing the last learning entry of the day removes the day for the partner too');

  const r1 = randomUUID();
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, r1])) === 'ok', '20: B cheers A');
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, r1])) === 'duplicate', '20: the same cheer sent again (a network retry) is not counted twice');
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, randomUUID()])) === 'already_today', '20: one cheer a day from B to A');
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TB, randomUUID()])) === 'unavailable', '20: no cheering oneself');
  check((await tg(TC, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, randomUUID()])) === 'unavailable', '20: C cannot cheer in a challenge C is not in');
  const pa = await progOf(TA);
  check(memberOf(pa, TA)?.cheersReceived === 1 && memberOf(await progOf(TB), TA)?.cheeredToday === true, '20: A sees one cheer; B sees it was given today');

  await as(TA, 'select public.set_consent(true, false)');
  const hidden = memberOf(await progOf(TB), TA);
  check(hidden?.visibility === 'hidden' && hidden.days === null, '20: A withdraws social consent → B no longer sees A\'s progress', JSON.stringify(hidden));
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, randomUUID()])) === 'unavailable', '20: …and cannot cheer A');
  await as(TA, 'select public.set_consent(true, true)');
  await as(TA, 'select public.block_user($1)', [TB]);
  check(memberOf(await progOf(TB), TA)?.visibility === 'hidden' && memberOf(await progOf(TA), TB)?.visibility === 'hidden', '20: a block hides both sides at once');
  await as(TA, 'delete from public.blocks where blocked = $1', [TB]);
  check(memberOf(await progOf(TB), TA)?.visibility === 'visible', '20: after unblocking, the agreed progress shows again');

  // The result after the challenge closes (dates moved back by the test; learning days inserted directly).
  const past = (n) => dayOf(Date.now() - n * 86400000);
  await db.query('update public.together_challenges set start_date = $2, end_date = $3 where id = $1', [inv.challengeId, past(9), past(3)]);
  const put = (uid, d, k) => db.query("insert into public.activity_events (event_id, user_id, installation_id, schema_version, operation, action_type, local_date, payload) values ($1, $2, 'dev', 2, 'create', $3, $4, '{}')", [`seed-${randomUUID()}`, uid, k, d]);
  for (const d of [9, 7, 5]) await put(TA, past(d), 'learningTrack');
  for (const d of [8, 6]) await put(TB, past(d), 'torahStudy');
  await put(TB, past(2), 'torahStudy'); // after the last day: not counted
  const fa = await progOf(TA);
  const fb = await progOf(TB);
  check(fa?.state === 'finished' && memberOf(fa, TA)?.days === 3 && memberOf(fa, TB)?.days === 2, '20: after it closes: A 3 days, B 2 (a day after the end does not count)', JSON.stringify(fa?.members));
  check(fa?.result?.outcome === 'first' && fa.result.met === true && fb?.result?.outcome === 'second' && fb.result.met === false, '20: the result by the agreed rule – more days first, the goal of 3 met or not', JSON.stringify([fa?.result, fb?.result]));
  check((await tg(TB, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, TA, randomUUID()])) === 'unavailable', '20: no cheering after the challenge closed');
  const metA = (await tg(TA, 'select public.my_together() r'))?.challenges?.find((c) => c.id === inv.challengeId)?.met;
  const metB = (await tg(TB, 'select public.my_together() r'))?.challenges?.find((c) => c.id === inv.challengeId)?.met;
  check(metA === true && metB === false, '20: my challenges say whether I reached the goal (A yes, B no)', JSON.stringify([metA, metB]));

  const again = await tg(TA, 'select public.rematch_together($1) r', [inv.challengeId]);
  check((await tg(TC, 'select public.preview_challenge_invite($1) r', [again?.code]))?.state === 'invalid', '20: another round: only the partner can use that invitation');
  const mine = await tg(TB, 'select public.my_together() r');
  check(mine?.invitations?.some((i) => i.code === again?.code && i.inviter === 'אבי'), '20: …and the partner sees it waiting', JSON.stringify(mine?.invitations));

  const inv2 = await tg(TA, "select public.create_challenge_invite('learn-3-of-7') r");
  await tg(TC, 'select public.join_challenge_invite($1, true) r', [inv2.code]);
  await as(TC, 'select public.leave_together($1)', [inv2.challengeId]);
  check(memberOf(await progOf(TA, inv2.challengeId), TC)?.visibility === 'left' && (await progOf(TC, inv2.challengeId))?.state === 'unavailable', '20: leaving: the other side sees "left"; the one who left sees nothing more');

  const ex = await tg(TA, 'select public.export_my_data() r');
  check(Array.isArray(ex?.togetherChallenges) && ex.togetherChallenges.length >= 2 && ex.togetherCheersReceived?.length >= 1 && !JSON.stringify(ex).includes(TB), "20: A's own export includes the challenges and cheers – and nothing of the partner's", JSON.stringify(ex?.togetherChallenges?.length));

  // Turning backup on for the challenge: "only from now" sets the floor – once, and only before anything was backed up.
  const TF = await newUser();
  await as(TF, 'select public.set_consent(true, true)');
  const bf = await tg(TF, 'select public.backup_from_now() r');
  check(bf?.floor !== null && bf?.epoch === 1 && bf?.decisionPending === false, '20: "only from now" on first backup sets the floor', JSON.stringify(bf));
  let sf = reducer(createFreshState(Date.now() - 3600000), { type: 'addAction', payload: { key: 'torahStudy', now: Date.now() - 3600000, dateKey: dayOf(Date.now() - 3600000) } });
  const before = await submit(TF, eventsFrom(sf, 'dev-tf'));
  check(before.rows[0]?.outcome === 'rejected' && before.rows[0]?.reason === 'before_backup_floor', '20: an entry recorded before it is not uploaded', JSON.stringify(before.rows));
  check((await tg(TA, 'select public.backup_from_now() r'))?.floor === null, '20: an account that already has entries on the server keeps its history (no floor added later)');

  }

  {
  // 21. Friends and cheers (after the first two-phone test): a friend code in the same code space,
  //     an explicit yes, sharing WHAT was learned only by choice (learning only, no time), יישר כוח on
  //     one entry (once, retry-safe, not on an undone entry), one inbox for every cheer with "seen",
  //     in-app challenge invitations only to a friend, removing, blocking and unblocking.
  const FA = await newUser();
  const FB = await newUser();
  const FC = await newUser();
  const q = async (uid, sql, params = []) => (await as(uid, sql, params)).rows[0]?.r;
  const qe = async (uid, sql, params = []) => (await as(uid, sql, params)).error ?? '';
  check(/consent_required/.test(await qe(FA, 'select public.create_friend_invite() r')), '21: no friend invitation without social consent');
  for (const u of [FA, FB, FC]) await as(u, 'select public.set_consent(true, true)');
  await as(FA, "update public.profiles set display_name = 'אהרן'");
  await as(FB, "update public.profiles set display_name = 'ברוך'");
  const fi = await q(FA, 'select public.create_friend_invite() r');
  check(/^[A-HJ-NP-Z2-9]{8}$/.test(fi?.code ?? ''), '21: a friend invitation is an 8-character code, like a challenge code', JSON.stringify(fi));
  const fp = await q(FB, 'select public.preview_invite($1) r', [fi.code.toLowerCase()]);
  check(fp?.state === 'ok' && fp.kind === 'friend' && fp.inviter === 'אהרן' && fp.alreadyFriends === false, '21: the receiver sees a FRIEND invitation and who sends it', JSON.stringify(fp));
  const ci = await q(FA, "select public.create_challenge_invite('learn-3-of-7') r");
  const cp = await q(FB, 'select public.preview_invite($1) r', [ci.code]);
  check(cp?.state === 'ok' && cp.kind === 'challenge' && cp.target === 3 && cp.inviter === 'אהרן', '21: one code box – a challenge code previews as a challenge', JSON.stringify(cp));
  check((await q(FB, 'select public.join_challenge_invite($1, true) r', [fi.code]))?.state === 'invalid', '21: a friend code cannot be used to join a challenge');
  check((await q(FB, 'select public.accept_friend_invite($1, false) r', [fi.code]))?.state === 'terms_required', '21: becoming friends needs an explicit yes');
  check((await q(FA, 'select public.accept_friend_invite($1, true) r', [fi.code]))?.state === 'invalid', '21: the sender cannot accept the own invitation');
  const acc = await q(FB, 'select public.accept_friend_invite($1, true, true) r', [fi.code]);
  check(acc?.state === 'friends' && acc.friend === 'אהרן', '21: B says yes – friends (and chooses to share learning)', JSON.stringify(acc));
  check((await q(FC, 'select public.accept_friend_invite($1, true) r', [fi.code]))?.state === 'invalid', '21: a used friend code lets nobody else in');
  let fa = await q(FA, 'select public.my_friends() r');
  check(fa?.friends?.length === 1 && fa.friends[0].name === 'ברוך' && fa.friends[0].sharesLearning === true, '21: A sees B as a friend who shares learning', JSON.stringify(fa?.friends));
  check(fa?.me?.shareLearning === false && fa.myLearning.length === 0, '21: A did not choose to share – off by default');

  const d0 = Date.now();
  const dk = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(d0));
  let sbf = reducer(createFreshState(d0), { type: 'addAction', payload: { key: 'learningTrack', now: d0, dateKey: dk, refId: `dailyHalacha:${dk}` } });
  sbf = reducer(sbf, { type: 'addAction', payload: { key: 'torahStudy', now: d0 + 1, dateKey: dk } });
  sbf = reducer(sbf, { type: 'addAction', payload: { key: 'chesed', now: d0 + 2, dateKey: dk } });
  sbf = reducer(sbf, { type: 'addAction', payload: { key: 'shacharit', now: d0 + 3, dateKey: dk } });
  const subB = await submit(FB, eventsFrom(sbf, 'dev-fb'));
  check(subB.rows.length === 4 && subB.rows.every((r) => r.outcome === 'accepted'), '21: B backs up two learning entries, an act of kindness and a prayer', JSON.stringify(subB.rows) + (subB.error ?? ''));
  fa = await q(FA, 'select public.my_friends() r');
  const items = fa?.friends?.[0]?.learning ?? [];
  check(items.length === 2 && items.every((i) => ['learningTrack', 'torahStudy'].includes(i.action)), "21: A sees B's two learning entries – not the act of kindness, not the prayer", JSON.stringify(items));
  check(items.some((i) => i.track === 'dailyHalacha') && !/T\d\d:\d\d|installation|minyan|occurred/.test(JSON.stringify(items)), '21: …with the name of the track only – no time, no device', JSON.stringify(items));
  check((await q(FC, 'select public.my_friends() r'))?.friends?.length === 0, '21: C (not a friend) sees nobody');

  const halacha = items.find((i) => i.track === 'dailyHalacha');
  const torah = items.find((i) => i.action === 'torahStudy');
  const k1 = randomUUID();
  check((await q(FA, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, k1])) === 'ok', "21: A gives יישר כוח on B's learning");
  check((await q(FA, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, k1])) === 'duplicate', '21: the same tap sent again (a retry) is not counted twice');
  check((await q(FA, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, randomUUID()])) === 'already', '21: once per entry per friend');
  check((await q(FC, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, randomUUID()])) === 'unavailable', '21: C (not a friend) cannot');
  check((await q(FB, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, randomUUID()])) === 'unavailable', '21: nobody cheers oneself');
  const fb = await q(FB, 'select public.my_friends() r');
  check(fb?.myLearning?.find((i) => i.eventId === halacha.eventId)?.kudos === 1, '21: B sees one יישר כוח on that entry', JSON.stringify(fb?.myLearning));

  let inbox = await q(FB, 'select public.my_cheers() r');
  check(inbox?.length === 1 && inbox[0].kind === 'learning' && inbox[0].from === 'אהרן' && inbox[0].track === 'dailyHalacha' && inbox[0].seen === false, "21: B's inbox – a new יישר כוח from A on הלכה יומית", JSON.stringify(inbox));
  check((await q(FB, 'select public.mark_cheers_seen($1) r', [inbox.map((c) => c.id)])) === 1 && (await q(FB, 'select public.my_cheers() r'))?.length === 0, '21: once seen, it is not celebrated again');
  check((await q(FB, 'select public.my_cheers(false) r'))?.length === 1, '21: …and stays in the history');
  await q(FB, 'select public.join_challenge_invite($1, true) r', [ci.code]);
  await q(FA, 'select public.cheer_together($1, $2, $3) r', [ci.challengeId, FB, randomUUID()]);
  inbox = await q(FB, 'select public.my_cheers() r');
  check(inbox?.length === 1 && inbox[0].kind === 'challenge' && inbox[0].from === 'אהרן', '21: a challenge cheer arrives in the same inbox', JSON.stringify(inbox));

  const voidT = { eventId: `void:${torah.eventId}`, operation: 'void', targetEventId: torah.eventId, payload: JSON.parse(voidEventPayload(`void:${torah.eventId}`, torah.eventId, 'dev-fb', d0 + 5000)) };
  await submit(FB, [voidT]);
  fa = await q(FA, 'select public.my_friends() r');
  check(fa?.friends?.[0]?.learning?.length === 1 && (await q(FA, 'select public.give_learning_kudos($1, $2) r', [torah.eventId, randomUUID()])) === 'unavailable', '21: an undone entry disappears from the feed and cannot be cheered', JSON.stringify(fa?.friends?.[0]?.learning));
  await as(FB, 'select public.set_share_learning(false)');
  fa = await q(FA, 'select public.my_friends() r');
  check(fa?.friends?.[0]?.sharesLearning === false && fa.friends[0].learning.length === 0 && (await q(FA, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, randomUUID()])) === 'unavailable', '21: B stops sharing – A sees no entry and cannot cheer one');
  await as(FB, 'select public.set_share_learning(true)');

  const inApp = await q(FA, "select public.create_challenge_invite('learn-3-of-7', 'Asia/Jerusalem', $1) r", [FB]);
  check(Boolean(inApp?.code) && (await q(FB, 'select public.my_together() r'))?.invitations?.some((i) => i.code === inApp.code), '21: A invites friend B inside the app – B sees it waiting, nothing to type');
  check(/unavailable/.test(await qe(FA, "select public.create_challenge_invite('learn-3-of-7', 'Asia/Jerusalem', $1) r", [FC])), '21: …but not someone A has no connection with');

  const exA = await q(FA, 'select public.export_my_data() r');
  const exB = await q(FB, 'select public.export_my_data() r');
  check(exA?.learningKudosGiven?.length === 1 && exB?.learningKudosReceived?.length === 1 && exA.togetherInvitations.some((i) => i.kind === 'friend'), '21: the export includes friend invitations and kudos given and received');

  await as(FB, 'select public.remove_friend($1)', [FA]);
  check((await q(FA, 'select public.my_friends() r'))?.friends?.length === 0 && (await q(FA, 'select public.give_learning_kudos($1, $2) r', [halacha.eventId, randomUUID()])) === 'unavailable', '21: removing a friend ends the visibility both ways');

  const fi2 = await q(FA, 'select public.create_friend_invite() r');
  await q(FB, 'select public.accept_friend_invite($1, true) r', [fi2.code]);
  check((await q(FA, 'select public.my_friends() r'))?.friends?.length === 1 && (await q(FB, 'select public.preview_invite($1) r', [ (await q(FA, 'select public.create_friend_invite() r')).code ]))?.alreadyFriends === true, '21: friends again with a new code (the preview says they already are)');
  await as(FB, 'select public.block_user($1)', [FA]);
  check((await q(FA, 'select public.my_friends() r'))?.friends?.length === 0 && (await q(FB, 'select public.my_cheers(false) r'))?.length === 0, "21: a block ends the friendship and hides the blocked person's cheers");
  const blocks = await q(FB, 'select public.my_blocks() r');
  check(blocks?.length === 1 && blocks[0].name === 'אהרן', '21: B sees whom B blocked, by name', JSON.stringify(blocks));
  const fromBlocked = await q(FA, 'select public.create_friend_invite() r');
  check((await q(FB, 'select public.preview_invite($1) r', [fromBlocked.code]))?.state === 'blocked_by_me', '21: the one who blocked is told why the code does not work');
  const fromBlocker = await q(FB, 'select public.create_friend_invite() r');
  check((await q(FA, 'select public.preview_invite($1) r', [fromBlocker.code]))?.state === 'invalid', '21: the blocked person learns nothing (the same answer as a wrong code)');
  await as(FB, 'select public.unblock_user($1)', [FA]);
  check((await q(FB, 'select public.my_blocks() r'))?.length === 0 && (await q(FB, 'select public.preview_invite($1) r', [fromBlocked.code]))?.state === 'ok' && (await q(FA, 'select public.my_friends() r'))?.friends?.length === 0, '21: unblocking – the code works again; the friendship does not come back by itself');
  check((await as(FC, 'select * from public.learning_kudos')).error !== null, '21: the kudos table is not readable directly');
  check((await as(null, 'select public.my_friends()')).error !== null && (await as(null, 'select public.my_cheers()')).error !== null, '21: the anonymous role cannot call the friend functions');
  }

  {
  // 22. Review 02.12 – R1: "only from now" and consent in ONE transaction (no upload of history in
  //     between); an older server copy is kept, not deleted. R2: "תודה" marks only the cheers shown.
  const RA = await newUser();
  const RB = await newUser();
  const q = async (uid, sql, params = []) => (await as(uid, sql, params)).rows[0]?.r;
  const t0 = Date.now() - 3 * 3600000;
  const dk = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(ms));
  let sa = reducer(createFreshState(t0), { type: 'addAction', payload: { key: 'torahStudy', now: t0, dateKey: dk(t0) } });
  check(/consent_required/.test((await submit(RA, eventsFrom(sa, 'dev-ra'))).error ?? ''), '22: before the choice, nothing is uploaded');
  const en = await q(RA, 'select public.enable_social_backup($1, true) r', ['רות']);
  check(en?.floorSet === true && en.floor !== null && en.historyOnServer === false, '22: one call – name, backup, sharing and the floor "from now"', JSON.stringify(en));
  const prof = (await as(RA, 'select display_name, consent_cloud_backup, consent_social from public.profiles')).rows[0];
  check(prof?.display_name === 'רות' && prof.consent_cloud_backup && prof.consent_social, '22: …all set together', JSON.stringify(prof));
  const old = await submit(RA, eventsFrom(sa, 'dev-ra'));
  check(old.rows[0]?.outcome === 'rejected' && old.rows[0]?.reason === 'before_backup_floor', '22: an entry recorded before the choice is not uploaded afterwards', JSON.stringify(old.rows));
  // An account with an older copy on the server, backup turned off (copy kept), then "from now" again.
  let sb = reducer(createFreshState(t0), { type: 'addAction', payload: { key: 'torahStudy', now: t0, dateKey: dk(t0) } });
  await as(RB, 'select public.set_consent(true, false)');
  await submit(RB, eventsFrom(sb, 'dev-rb'));
  await as(RB, 'select public.set_consent(false, false)');
  const t1 = Date.now() - 3600000;
  sb = reducer(sb, { type: 'addAction', payload: { key: 'learningTrack', now: t1, dateKey: dk(t1), refId: `dailyHalacha:${dk(t1)}` } });
  const en2 = await q(RB, 'select public.enable_social_backup($1, true) r', ['בני']);
  const kept = (await as(RB, 'select count(*)::int n from public.activity_events')).rows[0]?.n;
  check(en2?.historyOnServer === true && en2.floorSet === true && kept === 1, '22: an older server copy is kept, never deleted by "from now"', JSON.stringify({ en2, kept }));
  const mid = await submit(RB, eventsFrom(sb, 'dev-rb'));
  check(mid.rows.some((r) => r.outcome === 'rejected' && r.reason === 'before_backup_floor'), '22: …and what was recorded while backup was off stays on the device', JSON.stringify(mid.rows));
  const en3 = await q(RB, 'select public.enable_social_backup($1, true) r', ['בני']);
  check(en3?.floorSet === false, '22: backup that is already on is not narrowed');
  // R2
  for (const u of [RA, RB]) await as(u, 'select public.set_consent(true, true)');
  const inv = await q(RA, "select public.create_challenge_invite('learn-3-of-7') r");
  await q(RB, 'select public.join_challenge_invite($1, true) r', [inv.code]);
  await q(RA, 'select public.cheer_together($1, $2, $3) r', [inv.challengeId, RB, randomUUID()]);
  const shown = await q(RB, 'select public.my_cheers() r');
  // A second cheer arrives while the first is on screen (another day, inserted directly).
  await db.query("insert into public.together_cheers (challenge_id, from_user, to_user, day, request_id) values ($1, $2, $3, current_date - 1, gen_random_uuid())", [inv.challengeId, RA, RB]);
  check((await q(RB, 'select public.mark_cheers_seen($1) r', [shown.map((c) => c.id)])) === 1, '22: "תודה" marks the one cheer that was shown');
  check((await q(RB, 'select public.my_cheers() r'))?.length === 1, '22: …the one that arrived meanwhile stays unseen and is celebrated next');
  check((await q(RB, 'select public.mark_cheers_seen($1) r', [['c999999999']])) === 0, '22: an id that is not mine marks nothing');
  }
  {
  // 23. "טבלת הצדיקים" (02.12.2026): participation days confirmed explicitly, opt-in, friends only.
  const [LA, LB, LC, LD] = [await newUser(), await newUser(), await newUser(), await newUser()];
  const q = async (uid, sql, params = []) => (await as(uid, sql, params)).rows[0]?.r;
  const qe = async (uid, sql, params = []) => (await as(uid, sql, params)).error ?? '';
  check(/consent_required/.test(await qe(LA, 'select public.set_leaderboard(true) r')), '23: no table without social consent');
  for (const [u, n] of [[LA, 'אורי'], [LB, 'בתיה'], [LC, 'גדי'], [LD, 'דנה']]) await q(u, 'select public.enable_social_backup($1, true) r', [n]);
  check((await q(LA, "select public.leaderboard('week') r"))?.state === 'not_joined', '23: before joining, the table is not shown');
  check(/not_joined/.test(await qe(LA, 'select public.mark_participation(true) r')), '23: "השתתפתי היום" only after joining');
  for (const u of [LA, LB, LC, LD]) await q(u, 'select public.set_leaderboard(true) r');
  // A–B and A–C are friends; D is not anyone's friend.
  for (const other of [LB, LC]) {
    const fi = await q(LA, 'select public.create_friend_invite() r');
    await q(other, 'select public.accept_friend_invite($1, true) r', [fi.code]);
  }
  const m1 = await q(LA, 'select public.mark_participation(true) r');
  const m2 = await q(LA, 'select public.mark_participation(true) r');
  check(m1?.participated === true && m2?.day === m1?.day, '23: a second tap is the same day');
  check(/bad_request/.test(await qe(LA, "select public.mark_participation(true, 'Mars/Base') r")), '23: an unknown time zone is refused');
  await q(LB, 'select public.mark_participation(true) r');
  await q(LD, 'select public.mark_participation(true) r');
  await db.query("insert into public.leaderboard_days (user_id, day) values ($1, current_date - 10), ($1, current_date - 40), ($2, current_date - 3)", [LB, LC]);
  const week = await q(LA, "select public.leaderboard('week') r");
  const names = (week?.rows ?? []).map((r) => r.name);
  check(week?.state === 'ok' && names.length === 3 && !names.includes('דנה'), '23: A sees A and A\'s friends only – not a stranger', JSON.stringify(week));
  check(week?.today === true && week.rows.find((r) => r.me)?.days === 1, '23: my own row and "today" are marked');
  check(JSON.stringify(Object.keys(week.rows[0]).sort()) === '["days","me","name","rank"]', '23: a row holds rank, name, days, me – no acts, times or ids', JSON.stringify(week.rows[0]));
  check((await q(LA, "select public.leaderboard('month') r"))?.rows.find((r) => r.name === 'בתיה')?.days === 2 && (await q(LA, "select public.leaderboard('all') r"))?.rows.find((r) => r.name === 'בתיה')?.days === 3, '23: the period counts the days in it (7 / 30 / all)');
  check((await q(LB, "select public.leaderboard('week') r"))?.rows.length === 2, '23: B sees only B and A (C is not B\'s friend)');
  check(/bad_request/.test(await qe(LA, "select public.leaderboard('year') r")), '23: an unknown period is refused');
  check((await as(LA, 'select * from public.leaderboard_days')).error !== null, '23: the days are not readable directly');
  check(/permission denied/.test(await qe(LA, 'update public.profiles set leaderboard_opt_in = true')), '23: joining only through the function');
  // C leaves: gone from A's table, its days deleted.
  await q(LC, 'select public.set_leaderboard(false) r');
  check(!(await q(LA, "select public.leaderboard('all') r"))?.rows.some((r) => r.name === 'גדי') && (await db.query('select count(*)::int n from public.leaderboard_days where user_id = $1', [LC])).rows[0].n === 0, '23: leaving removes the person and deletes their days');
  // B withdraws social consent: out of the table, and does not come back by itself.
  await as(LB, 'select public.set_consent(true, false)');
  check(!(await q(LA, "select public.leaderboard('all') r"))?.rows.some((r) => r.name === 'בתיה'), '23: withdrawing social consent takes the person out at once');
  await as(LB, 'select public.set_consent(true, true)');
  check(!(await q(LA, "select public.leaderboard('all') r"))?.rows.some((r) => r.name === 'בתיה'), '23: …and consent again does not rejoin by itself');
  // Blocking hides both ways.
  await q(LB, 'select public.set_leaderboard(true) r');
  await as(LA, 'select public.block_user($1)', [LB]);
  check(!(await q(LA, "select public.leaderboard('all') r"))?.rows.some((r) => r.name === 'בתיה') && (await q(LB, "select public.leaderboard('all') r"))?.rows.length === 1, '23: blocking removes each from the other\'s table');
  const ex = await q(LA, 'select public.export_my_data() r');
  check(Array.isArray(ex?.leaderboardDays) && ex.leaderboardDays.length === 1 && ex.profile?.leaderboard_opt_in === true, '23: the export holds the days and the choice');
  check(/undo|participated/.test(JSON.stringify(await q(LA, 'select public.mark_participation(false) r'))) && (await q(LA, "select public.leaderboard('week') r"))?.today === false, '23: "השתתפתי היום" can be undone');
  check((await as(null, "select public.leaderboard('week')")).error !== null, '23: the anonymous role cannot read the table');
  }
  {
  // 24. Group challenges (up to 6) and "תהילים יחד" (owner's decision 02.12.2026).
  const [GA, GB, GC, GD, GE] = [await newUser(), await newUser(), await newUser(), await newUser(), await newUser()];
  const q = async (uid, sql, params = []) => (await as(uid, sql, params)).rows[0]?.r;
  const qe = async (uid, sql, params = []) => (await as(uid, sql, params)).error ?? '';
  for (const [u, n] of [[GA, 'אלה'], [GB, 'בועז'], [GC, 'גילה'], [GD, 'דוד'], [GE, 'הדס']]) await q(u, 'select public.enable_social_backup($1, true) r', [n]);
  for (const other of [GB, GC, GD]) {
    const fi = await q(GA, 'select public.create_friend_invite() r');
    await q(other, 'select public.accept_friend_invite($1, true) r', [fi.code]);
  }
  check(/unavailable/.test(await qe(GA, "select public.create_group_challenge('tehillim-5-of-7', 'Asia/Jerusalem', $1) r", [[GB, GE]])), '24: a group invites friends only (E is not a friend)');
  check(/bad_definition/.test(await qe(GA, "select public.create_group_challenge('tehillim-9-of-7', 'Asia/Jerusalem', $1) r", [[GB]])), '24: an unknown definition is refused');
  const g = await q(GA, "select public.create_group_challenge('tehillim-5-of-7', 'Asia/Jerusalem', $1) r", [[GB, GC]]);
  check(g?.invited === 2, '24: A creates a tehillim group and invites B and C', JSON.stringify(g));
  let mb = await q(GB, 'select public.my_together() r');
  const invB = mb?.invitations?.[0];
  check(invB?.definition === 'tehillim-5-of-7' && invB.group === true && invB.inviter === 'אלה', '24: B sees the invitation, its kind and that it is a group', JSON.stringify(mb?.invitations));
  const pv = await q(GB, 'select public.preview_invite($1) r', [invB.code]);
  check(pv?.state === 'ok' && pv.target === 5 && pv.days === 7 && pv.group === true && pv.maxMembers === 6 && pv.members === 1, '24: the preview says 5 days in 7, a group of up to 6', JSON.stringify(pv));
  check((await q(GD, 'select public.join_challenge_invite($1, true) r', [invB.code]))?.state === 'invalid', "24: D cannot use B's personal invitation");
  check((await q(GB, 'select public.join_challenge_invite($1, true) r', [invB.code]))?.state === 'joined', '24: B joins');
  let pr = await q(GA, 'select public.together_progress($1) r', [g.challengeId]);
  check(pr?.state === 'pending' && pr.group === true && pr.members.length === 2, '24: a group does not start when the second member joins', JSON.stringify(pr));
  check(/unavailable/.test(await qe(GB, 'select public.start_group_challenge($1) r', [g.challengeId])), '24: only the creator starts the group');
  check(/unavailable/.test(await qe(GB, 'select public.add_group_invite($1) r', [g.challengeId])), '24: only the creator adds invitations');
  const open = await q(GA, 'select public.add_group_invite($1) r', [g.challengeId]);
  check(/^[A-HJ-NP-Z2-9]{8}$/.test(open?.code ?? ''), '24: the creator adds a code to send', JSON.stringify(open));
  check((await q(GE, 'select public.join_challenge_invite($1, true) r', [open.code]))?.state === 'joined', '24: E joins by the code');
  check((await q(GD, 'select public.join_challenge_invite($1, true) r', [open.code]))?.state === 'invalid', '24: a used code lets nobody else in');
  // The group size: members + open invitations never pass 6.
  const extra = [];
  for (let i = 0; i < 4; i++) extra.push(await qe(GA, 'select public.add_group_invite($1) r', [g.challengeId]));
  check(extra.filter((e) => e === '').length === 2 && /group_full/.test(extra[3]), '24: members and open invitations never exceed 6', JSON.stringify(extra));
  // B leaves while pending: only B leaves.
  await as(GB, 'select public.leave_together($1)', [g.challengeId]);
  pr = await q(GA, 'select public.together_progress($1) r', [g.challengeId]);
  check(pr?.state === 'pending' && pr.members.filter((m) => m.visibility !== 'left').length === 2, '24: a member who leaves a pending group does not cancel it', JSON.stringify(pr?.members));
  const st = await q(GA, 'select public.start_group_challenge($1) r', [g.challengeId]);
  check(st?.state === 'started', '24: the creator starts the group', JSON.stringify(st));
  mb = await q(GA, 'select public.my_together() r');
  const mine = mb?.challenges?.find((c) => c.id === g.challengeId);
  check(mine?.state === 'active' && mine.invite === null && mine.group === true, '24: open invitations end when the group starts', JSON.stringify(mine));
  check((await q(GC, 'select public.my_together() r'))?.invitations?.length === 0, "24: …C's unused invitation is gone too");
  // Tehillim days: from backed-up tehillim entries only; a learning entry does not count.
  const t0 = Date.now();
  const dk = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(ms));
  let se = reducer(createFreshState(t0), { type: 'addAction', payload: { key: 'tehillim', now: t0, dateKey: dk(t0) } });
  se = reducer(se, { type: 'addAction', payload: { key: 'tehillim', now: t0 + 1, dateKey: dk(t0) } });
  se = reducer(se, { type: 'addAction', payload: { key: 'torahStudy', now: t0 + 2, dateKey: dk(t0) } });
  const sub = await submit(GE, eventsFrom(se, 'dev-ge'));
  check(sub.rows.every((r) => r.outcome === 'accepted'), '24: E backs up two tehillim entries and a learning entry', JSON.stringify(sub.rows) + (sub.error ?? ''));
  pr = await q(GA, 'select public.together_progress($1) r', [g.challengeId]);
  const eRow = pr?.members?.find((m) => m.name === 'הדס');
  check(eRow?.days === 1 && pr.members.find((m) => m.isMe)?.days === 0, '24: one tehillim day for E (two entries the same day), learning not counted', JSON.stringify(pr?.members));
  check(!/torahStudy|tehillim"|chapter|T\d\d:\d\d/.test(JSON.stringify(pr.members)), '24: only the count is shared – no entry, chapter or time');
  // Finished: a place among all the visible members.
  await db.query("update public.together_challenges set start_date = current_date - 9, end_date = current_date - 3 where id = $1", [g.challengeId]);
  await db.query("update public.activity_events set local_date = current_date - 5 where user_id = $1", [GE]);
  const fa = await q(GA, 'select public.together_progress($1) r', [g.challengeId]);
  const fe = await q(GE, 'select public.together_progress($1) r', [g.challengeId]);
  check(fa?.state === 'finished' && fa.result.place === 2 && fa.result.of === 2 && fa.result.outcome === 'second', '24: A finishes second of two (B left, not counted)', JSON.stringify(fa?.result));
  check(fe?.result?.place === 1 && fe.result.outcome === 'first' && fe.result.met === false, '24: E is first, and the goal (5 days) not met', JSON.stringify(fe?.result));
  // Another round re-invites every member still in it.
  const re = await q(GE, 'select public.rematch_together($1) r', [g.challengeId]);
  check(re?.invited === 1, '24: another round invites the members still in the group', JSON.stringify(re));
  check((await q(GA, 'select public.my_together() r'))?.invitations?.some((i) => i.group === true && i.inviter === 'הדס'), '24: …A sees the new group invitation');
  // A pair still works as before, now also for tehillim.
  const pi = await q(GA, "select public.create_challenge_invite('tehillim-5-of-7') r");
  check((await q(GD, 'select public.join_challenge_invite($1, true) r', [pi.code]))?.state === 'joined' && (await q(GA, 'select public.together_progress($1) r', [pi.challengeId]))?.state === 'active', '24: a tehillim pair starts when the second joins');
  // Blocking: nobody joins a group next to someone they blocked.
  const g2 = await q(GA, "select public.create_group_challenge('learn-3-of-7', 'Asia/Jerusalem', $1) r", [[GB, GD]]);
  await q(GB, 'select public.join_challenge_invite($1, true) r', [(await q(GB, 'select public.my_together() r')).invitations.find((i) => i.inviter === 'אלה' && i.definition === 'learn-3-of-7').code]);
  await as(GD, 'select public.block_user($1)', [GB]);
  check(!(await q(GD, 'select public.my_together() r'))?.invitations?.some((i) => i.definition === 'learn-3-of-7'), '24: a group with someone D blocked is not offered to D');
  // The creator leaving a pending group cancels it.
  await as(GA, 'select public.leave_together($1)', [g2.challengeId]);
  check(!(await q(GB, 'select public.my_together() r'))?.challenges?.some((c) => c.id === g2.challengeId), '24: the creator leaving a pending group cancels it');
  check((await as(null, "select public.create_group_challenge('learn-3-of-7')")).error !== null, '24: the anonymous role cannot create a group');
  }
  await c1.end();
  await c2.end();
} catch (e) {
  failures.push(`exception: ${e.message}`);
} finally {
  await db.end();
}

console.log(`DB: ${passed.length} passed, ${failures.length} failed`);
for (const n of passed) console.log(`  PASS ${n}`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
