// "טבלת הצדיקים" (redesign 02.12.2026): two synthetic test accounts against the HOSTED staging project,
// in the app's web staging build (Chromium 390×844 ×2 – not phones). Friends are made through the
// server API first (that flow has its own demo); then, in the app: the Friends tab, an explicit join,
// "השתתפתי היום", both people in each other's table by days only, the periods, and leaving (the days go).
//   STAGING_SUPABASE_URL=… STAGING_PUBLISHABLE_KEY=… STAGING_TESTERS=<json outside the repo> DEMO_PAIR=d,e \
//   NODE_USE_ENV_PROXY=1 node scripts/demo/leaderboard-demo.mjs [--out docs/redesign/leaderboard-demo]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]] : [])).filter((x) => x.length));
const OUT = args.out ?? 'docs/redesign/leaderboard-demo';
fs.mkdirSync(OUT, { recursive: true });
const URL_ = process.env.STAGING_SUPABASE_URL;
const KEY = process.env.STAGING_PUBLISHABLE_KEY;
const all = JSON.parse(fs.readFileSync(process.env.STAGING_TESTERS, 'utf8'));
const [pa, pb] = (process.env.DEMO_PAIR ?? 'd,e').split(',');
const testers = { a: all[pa], b: all[pb] };
const names = { a: 'אבי', b: 'בתיה' };
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

// 1. Server setup for the two synthetic accounts: a clean slate, social consent, and friends.
const client = async (who) => {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email: testers[who].email, password: testers[who].password });
  if (error) throw error;
  return { sb, id: data.user.id };
};
const ca = await client('a');
const cb = await client('b');
for (const [me, other, who] of [[ca, cb, 'a'], [cb, ca, 'b']]) {
  await me.sb.rpc('unblock_user', { p_user: other.id });
  await me.sb.rpc('remove_friend', { p_user: other.id });
  await me.sb.rpc('set_leaderboard', { p_join: false }); // leaving deletes earlier demo days
  const r = await me.sb.rpc('enable_social_backup', { p_display_name: names[who], p_from_now: true });
  if (r.error) throw r.error;
}
const inv = await ca.sb.rpc('create_friend_invite');
const acc = await cb.sb.rpc('accept_friend_invite', { p_code: inv.data.code, p_accept: true, p_share_learning: false });
if (acc.data?.state !== 'friends') throw new Error(`friends: ${JSON.stringify(acc)}`);
// B joined and took part earlier in the week (API, as if from B's phone).
await cb.sb.rpc('set_leaderboard', { p_join: true });
await cb.sb.rpc('mark_participation', { p_on: true, p_tz: 'Asia/Jerusalem' });

// 2. The web staging build.
const DIST = 'dist-leaderboard';
const env = { ...process.env, VITE_BUILD_COMMIT: commit, VITE_BACKEND_ENV: 'staging', VITE_SUPABASE_URL: URL_, VITE_SUPABASE_PUBLISHABLE_KEY: KEY, VITE_SOCIAL: 'true', VITE_AUTH_PASSWORD: 'true', VITE_WEB_SQLITE: 'true' };
const b = spawnSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { env, encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const preview = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', '4193', '--strictPort'], { stdio: 'ignore', detached: true });
const APP = 'http://localhost:4193';
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(APP)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const steps = [];
const failures = [];
const browser = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined });
const mk = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true, timezoneId: 'Asia/Jerusalem', locale: 'he-IL' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  await p.goto(APP);
  return { ctx, p, name };
};
const A = await mk('a');
const pause = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
const visible = (u, sel) => u.p.locator(sel).first().isVisible().catch(() => false);
const text = (u, sel) => u.p.locator(sel).first().innerText().catch(() => '');
async function step(label, fn, check) {
  let ok = false;
  let detail;
  try {
    await fn();
    await pause();
    ok = Boolean(await check());
  } catch (e) {
    detail = e.message.split('\n')[0];
  }
  const n = String(steps.length + 1).padStart(2, '0');
  await A.p.screenshot({ path: path.join(OUT, `${n}-a.png`) });
  steps.push({ step: label, ok, frame: n, ...(detail ? { detail } : {}) });
  if (!ok) failures.push(`${label}${detail ? ` – ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` – ${detail}` : ''}`);
}
async function onboard(u) {
  await u.p.locator('#onboarding-name, [data-testid="avatar"]').first().waitFor({ timeout: 30000 });
  if (!(await visible(u, '#onboarding-name'))) return;
  await u.p.fill('#onboarding-name', names[u.name]);
  await u.p.click('text=המשך');
  await u.p.locator('button[aria-pressed]', { hasText: 'לימוד יומי' }).first().click();
  await u.p.click('text=/המשך \\(1 נבחרו\\)/');
  await u.p.click('text=מתחילים');
  await pause(600);
}

try {
  await step('A opens the app and signs in from the figure in the corner (personal area)', async () => {
    await onboard(A);
    await A.p.click('[data-testid="avatar"]');
    await A.p.locator('[data-testid="password-signin"]').scrollIntoViewIfNeeded();
    await A.p.fill('input[aria-label="דוא״ל חשבון בדיקה"]', testers.a.email);
    await A.p.fill('input[aria-label="סיסמת חשבון בדיקה"]', testers.a.password);
    await A.p.click('text=כניסה לחשבון בדיקה');
    if (await A.p.locator('#onboarding-name').waitFor({ timeout: 15000 }).then(() => true, () => false)) await onboard(A);
  }, async () => (await A.p.locator('text=כניסה לחשבון בדיקה').count()) === 0);

  await step('Friends tab: the table is offered, nothing is shared before an explicit join', async () => {
    await A.p.click('[data-testid="tab-friends"]');
    await pause(3000);
  }, async () => (await visible(A, '[data-testid="leaderboard-join"]')) && /לא מה נעשה/.test(await text(A, '[data-testid="leaderboard-intro"]')));

  await step('A joins: A and B (who joined from another device) are in the table, by days only', async () => {
    await A.p.click('[data-testid="leaderboard-join"]');
    await pause(2500);
  }, async () => {
    const rows = await A.p.locator('[data-testid="leaderboard-row"]').allInnerTexts();
    return rows.length === 2 && rows.some((r) => /בתיה/.test(r) && /1/.test(r)) && rows.some((r) => /אבי/.test(r) && /\(אני\)/.test(r));
  });

  await step('"השתתפתי היום": A now has a day too', async () => {
    await A.p.click('[data-testid="participated-today"]');
    await pause(2500);
  }, async () => /1 יום/.test(await text(A, '[data-testid="leaderboard-mine"]')) && (await A.p.locator('[data-testid="participated-today"][aria-pressed="true"]').count()) === 1);

  await step('B sees A in B\'s own table (server, as B)', async () => undefined, async () => {
    const r = (await cb.sb.rpc('leaderboard', { p_period: 'week', p_tz: 'Asia/Jerusalem' })).data;
    return r?.state === 'ok' && r.rows.length === 2 && r.rows.every((x) => x.days === 1) && r.rows.every((x) => Object.keys(x).sort().join() === 'days,me,name,rank');
  });

  await step('periods: this week / this month / since joining', async () => {
    await A.p.click('[data-testid="seg-month"]');
    await pause(1500);
  }, async () => (await A.p.locator('[data-testid="leaderboard-row"]').count()) === 2);

  await step('A leaves the table: confirmation, then the days are deleted and B no longer sees A', async () => {
    await A.p.click('[data-testid="leaderboard-leave"]');
    await A.p.click('text=יציאה ומחיקה');
    await pause(2500);
  }, async () => {
    const r = (await cb.sb.rpc('leaderboard', { p_period: 'all', p_tz: 'Asia/Jerusalem' })).data;
    return (await visible(A, '[data-testid="leaderboard-join"]')) && r?.rows.length === 1 && r.rows[0].me;
  });
} finally {
  await browser.close();
  try {
    process.kill(-preview.pid);
  } catch {}
  fs.rmSync(DIST, { recursive: true, force: true });
  // Leave the synthetic accounts clean.
  for (const c of [ca, cb]) await c.sb.rpc('set_leaderboard', { p_join: false });
  fs.writeFileSync(path.join(OUT, 'demo.json'), JSON.stringify({ build: 'web staging build – Chromium 390×844, not a phone', server: 'hosted staging', commit, steps, failures }, null, 2));
  console.log(`Leaderboard demo: ${steps.length - failures.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
}
