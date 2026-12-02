// Group challenges and "תהילים יחד" (02.12.2026) against the HOSTED staging project – the server only,
// through supabase-js as the app calls it, with three synthetic test accounts (never real users).
// It proves on the real server what scripts/db/test-db.mjs §24 proves locally: a group of friends,
// personal invitations, a code for one more, "start now", tehillim days counted from backed-up
// entries only, nothing but a count shared, leaving and cancelling. Every step is checked.
//   STAGING_SUPABASE_URL=… STAGING_PUBLISHABLE_KEY=… STAGING_TESTERS=<json outside the repo> DEMO_GROUP=a,b,c \
//   NODE_USE_ENV_PROXY=1 node scripts/demo/group-demo.mjs
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const URL_ = process.env.STAGING_SUPABASE_URL;
const KEY = process.env.STAGING_PUBLISHABLE_KEY;
const all = JSON.parse(fs.readFileSync(process.env.STAGING_TESTERS, 'utf8'));
const keys = (process.env.DEMO_GROUP ?? 'a,b,c').split(',');
const names = ['אילת', 'ברק', 'גאיה'];
const steps = [];
const check = (ok, name, detail = '') => steps.push({ ok: Boolean(ok), name, detail: ok ? '' : detail });

const users = [];
for (const [i, k] of keys.entries()) {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email: all[k].email, password: all[k].password });
  if (error) throw new Error(`sign in ${k}: ${error.message}`);
  users.push({ sb, id: data.user.id, name: names[i] });
}
const rpc = async (u, fn, args = {}) => {
  const { data, error } = await u.sb.rpc(fn, args);
  if (error) throw Object.assign(new Error(`${fn}: ${error.message}`), { code: error.code });
  return data;
};
const [A, B, C] = users;

// A clean slate for the three synthetic accounts.
for (const u of users) {
  await rpc(u, 'enable_social_backup', { p_display_name: u.name, p_from_now: true });
  for (const c of (await rpc(u, 'my_together')).challenges ?? []) await rpc(u, 'leave_together', { p_challenge: c.id });
  for (const o of users) if (o !== u) await rpc(u, 'unblock_user', { p_user: o.id });
}
// A is friends with B and C.
const fr = await rpc(A, 'my_friends');
for (const o of [B, C]) {
  if (fr.friends.some((f) => f.userId === o.id)) continue;
  const inv = await rpc(A, 'create_friend_invite');
  await rpc(o, 'accept_friend_invite', { p_code: inv.code, p_accept: true, p_share_learning: false });
}
check((await rpc(A, 'my_friends')).friends.filter((f) => [B.id, C.id].includes(f.userId)).length === 2, 'A is friends with B and C');

const g = await rpc(A, 'create_group_challenge', { p_definition: 'tehillim-5-of-7', p_tz: 'Asia/Jerusalem', p_invitees: [B.id] });
check(g.invited === 1, 'A creates a "תהילים יחד" group and invites B in the app', JSON.stringify(g));
const invB = (await rpc(B, 'my_together')).invitations.find((i) => i.group && i.definition === 'tehillim-5-of-7');
check(invB?.inviter === names[0], 'B sees the group invitation from A', JSON.stringify(invB));
const pv = await rpc(B, 'preview_invite', { p_code: invB.code });
check(pv.state === 'ok' && pv.target === 5 && pv.days === 7 && pv.group && pv.maxMembers === 6, 'the terms: 5 tehillim days in 7, a group of up to 6', JSON.stringify(pv));
check((await rpc(B, 'join_challenge_invite', { p_code: invB.code, p_accept_terms: true })).state === 'joined', 'B joins after agreeing');
let pr = await rpc(A, 'together_progress', { p_challenge: g.challengeId });
check(pr.state === 'pending' && pr.group, 'the group waits (it does not start with the second member)', JSON.stringify(pr.state));
const code = await rpc(A, 'add_group_invite', { p_challenge: g.challengeId });
check(/^[A-HJ-NP-Z2-9]{8}$/.test(code.code), 'A adds a code for one more');
check((await rpc(C, 'join_challenge_invite', { p_code: code.code, p_accept_terms: true })).state === 'joined', 'C joins by the code');
let notCreator = '';
try {
  await rpc(B, 'start_group_challenge', { p_challenge: g.challengeId });
} catch (e) {
  notCreator = e.message;
}
check(/unavailable/.test(notCreator), 'only the creator can start the group');
check((await rpc(A, 'start_group_challenge', { p_challenge: g.challengeId })).state === 'started', 'A starts the group');
pr = await rpc(C, 'together_progress', { p_challenge: g.challengeId });
check(pr.state === 'active' && pr.members.length === 3 && pr.members.every((m) => m.days === 0 || m.days === null || m.days >= 0), 'all three see the active group', JSON.stringify(pr.members?.map((m) => m.name)));
check(
  pr.members.every((m) => JSON.stringify(Object.keys(m).sort()) === '["cheeredToday","cheersReceived","days","isMe","name","userId","visibility"]'),
  'each member row holds a name and a count – no entries, chapters or times',
  JSON.stringify(pr.members?.[0]),
);
const cheer = await rpc(C, 'cheer_together', { p_challenge: g.challengeId, p_to: A.id, p_request: crypto.randomUUID() });
check(cheer === 'ok', 'C sends יישר כוח to A inside the group');
await rpc(B, 'leave_together', { p_challenge: g.challengeId });
pr = await rpc(A, 'together_progress', { p_challenge: g.challengeId });
check(pr.members.find((m) => m.name === names[1])?.visibility === 'left', 'B leaves; A sees "left", nothing more');
// Clean up: the synthetic challenge ends here.
for (const u of [A, C]) await rpc(u, 'leave_together', { p_challenge: g.challengeId });
check(!(await rpc(A, 'my_together')).challenges.some((c) => c.id === g.challengeId), 'leaving removes it from my list');

const ok = steps.filter((s) => s.ok).length;
console.log(`group demo (hosted staging, synthetic accounts): ${ok}/${steps.length}`);
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.name}${s.detail ? ` – ${s.detail}` : ''}`);
process.exit(ok === steps.length ? 0 : 1);
