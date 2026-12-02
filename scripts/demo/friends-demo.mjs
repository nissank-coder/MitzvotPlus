// "לומדים יחד" – friends and cheers (after the first two-phone test, 28.11.2026): a recorded run of
// two people against the HOSTED staging project in the app's web staging build (Chromium 390×844 ×2 –
// not phones). Friend code pasted as a whole message, an explicit yes with the sharing choice, an
// in-app challenge invitation (no code), learning seen by the friend, יישר כוח on it, the big
// "שכוייח" celebration on the other side, the prominent "קיבלת" pill, offline: the last state stays.
// Each step is checked; a frame of both screens is kept; the two recordings become one video.
//   STAGING_SUPABASE_URL=… STAGING_PUBLISHABLE_KEY=… STAGING_TESTERS=<json outside the repo> DEMO_PAIR=d,e \
//   NODE_USE_ENV_PROXY=1 node scripts/demo/friends-demo.mjs [--out docs/friends-and-cheers/demo]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]] : [])).filter((x) => x.length));
const OUT = args.out ?? 'docs/friends-and-cheers/demo';
fs.mkdirSync(OUT, { recursive: true });
const URL_ = process.env.STAGING_SUPABASE_URL;
const KEY = process.env.STAGING_PUBLISHABLE_KEY;
const all = JSON.parse(fs.readFileSync(process.env.STAGING_TESTERS, 'utf8'));
const [pa, pb] = (process.env.DEMO_PAIR ?? 'd,e').split(',');
const testers = { a: all[pa], b: all[pb] };
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const DIST = 'dist-together';

// 1. A clean slate for the two synthetic accounts: no challenge, no friendship, no block, nothing unseen.
const ids = {};
for (const who of ['a', 'b']) {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
  const { data } = await sb.auth.signInWithPassword({ email: testers[who].email, password: testers[who].password });
  ids[who] = data.user.id;
}
for (const who of ['a', 'b']) {
  const other = ids[who === 'a' ? 'b' : 'a'];
  const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
  await sb.auth.signInWithPassword({ email: testers[who].email, password: testers[who].password });
  const mine = (await sb.rpc('my_together')).data;
  for (const c of mine?.challenges ?? []) await sb.rpc('leave_together', { p_challenge: c.id });
  await sb.rpc('unblock_user', { p_user: other });
  await sb.rpc('remove_friend', { p_user: other });
  await sb.rpc('set_share_learning', { p_share: false });
  const unseen = (await sb.rpc('my_cheers', { p_unseen_only: true })).data ?? [];
  await sb.rpc('mark_cheers_seen', { p_ids: unseen.map((c) => c.id) });
  await sb.rpc('set_consent', { p_cloud_backup: false, p_social: false, p_delete_cloud_data: false });
}

// Kudos between the two from an earlier run of this script (synthetic accounts, staging only), so
// today's entry can be cheered again – the same Management API access as the migrations.
{
  const q = `delete from public.learning_kudos where (from_user = '${ids.a}' and to_user = '${ids.b}') or (from_user = '${ids.b}' and to_user = '${ids.a}')`;
  const r = await fetch(`https://api.supabase.com/v1/projects/${new URL(URL_).hostname.split('.')[0]}/database/query`, {
    method: 'POST',
    headers: { Authorization: 'Bearer proxy-injected', 'content-type': 'application/json' },
    body: JSON.stringify({ query: q }),
  });
  if (!r.ok) throw new Error(`reset kudos: ${r.status}`);
}

// 2. The web staging build.
const env = { ...process.env, VITE_BUILD_COMMIT: commit, VITE_BACKEND_ENV: 'staging', VITE_SUPABASE_URL: URL_, VITE_SUPABASE_PUBLISHABLE_KEY: KEY, VITE_SOCIAL: 'true', VITE_AUTH_PASSWORD: 'true', VITE_WEB_SQLITE: 'true' };
const b = spawnSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { env, encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const preview = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', '4191', '--strictPort'], { stdio: 'ignore', detached: true });
const APP = 'http://localhost:4191';
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(APP)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const steps = [];
const failures = [];
// As in the app's Android WebView (Capacitor allows media without a tap), so the "שכוייח" sound can play.
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined });
const sounds = [];
const mk = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true, timezoneId: 'Asia/Jerusalem', locale: 'he-IL', permissions: ['clipboard-read', 'clipboard-write'], recordVideo: { dir: path.join(OUT, `raw-${name}`), size: { width: 390, height: 844 } } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.on('response', (r) => /cheer-[^/]*\.mp3$/.test(r.url()) && sounds.push({ who: name, status: r.status() }));
  await p.exposeFunction('__soundPlayed', (src) => sounds.push({ who: name, played: String(src).split('/').pop() }));
  await p.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return play.call(this).then((v) => (window.__soundPlayed?.(this.currentSrc || this.src), v));
    };
  });
  await p.goto(APP);
  return { ctx, p, name };
};
const A = await mk('a');
const B = await mk('b');
const pause = (ms = 900) => new Promise((r) => setTimeout(r, ms));
async function frame() {
  const n = String(steps.length + 1).padStart(2, '0');
  for (const u of [A, B]) await u.p.screenshot({ path: path.join(OUT, `${n}-${u.name}.jpg`), type: 'jpeg', quality: 78 });
  return n;
}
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
  const n = await frame();
  steps.push({ step: label, ok, frame: n, ...(detail ? { detail } : {}) });
  if (!ok) failures.push(`${label}${detail ? ` – ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` – ${detail}` : ''}`);
}
const visible = (u, sel) => u.p.locator(sel).first().isVisible().catch(() => false);
const text = (u, sel) => u.p.locator(sel).first().innerText().catch(() => '');

async function onboard(u, name, ashkenaz) {
  await u.p.locator('#onboarding-name, [data-testid="avatar"]').first().waitFor({ timeout: 30000 });
  if (!(await visible(u, '#onboarding-name'))) return;
  await u.p.fill('#onboarding-name', name);
  await u.p.click('text=המשך');
  await u.p.locator('button[aria-pressed]', { hasText: 'לימוד יומי' }).first().click();
  await u.p.click('text=/המשך \\(1 נבחרו\\)/');
  // The last step holds gender, nusach and city.
  if (ashkenaz) await u.p.locator('button', { hasText: /^אשכנז/ }).first().click();
  await u.p.click('text=מתחילים');
  await pause(600);
}
async function signIn(u, who) {
  await u.p.click('[data-testid="avatar"]');
  await u.p.locator('[data-testid="password-signin"]').scrollIntoViewIfNeeded();
  await u.p.fill('input[aria-label="דוא״ל חשבון בדיקה"]', testers[who].email);
  await u.p.fill('input[aria-label="סיסמת חשבון בדיקה"]', testers[who].password);
  await u.p.click('text=כניסה לחשבון בדיקה');
  const asked = await u.p.locator('#onboarding-name').waitFor({ timeout: 20000 }).then(() => true, () => false);
  if (asked) await onboard(u, who === 'a' ? 'אבי' : 'בתיה', who === 'a');
}
// Redesign (02.12.2026): "לומדים יחד" is in the Friends tab, beside טבלת הצדיקים.
async function openTogether(u) {
  await u.p.click('[data-testid="tab-friends"]');
  await u.p.click('[data-testid="seg-together"]');
  await pause(2000);
}

try {
  await step('both open the app, sign in with their own test account (A prays nusach Ashkenaz)', async () => {
    await onboard(A, 'אבי', true);
    await onboard(B, 'בתיה', false);
    await signIn(A, 'a');
    await signIn(B, 'b');
  }, async () => (await A.p.locator('text=כניסה לחשבון בדיקה').count()) === 0 && (await B.p.locator('text=כניסה לחשבון בדיקה').count()) === 0);

  await step('home: "רמת התמדה" with the points to the next level; before agreeing, the "לומדים יחד" card only invites', async () => {
    await A.p.click('[aria-label="היום"]');
    await pause(2500);
  }, async () => /רמת התמדה \d+/.test(await text(A, '[data-testid="home-level"]')) && /לרמה הבאה|השלמת את כל הרמות/.test(await text(A, '[data-testid="home-level"]')) && (await visible(A, '[data-testid="home-together-start"]')));

  await step('both agree to share in "לומדים יחד"', async () => {
    for (const [u, name] of [[A, 'אבי'], [B, 'בתיה']]) {
      await openTogether(u);
      await u.p.locator('[data-testid="together-name"]').fill(name);
      await u.p.click('text=מסכים ומשתתף');
      await pause(2500);
    }
  }, async () => (await visible(A, '[data-testid="together-tab-friends"]')) && (await visible(B, '[data-testid="together-tab-friends"]')));

  let message = '';
  await step('A adds a friend: one code, sent through the share sheet (here: copied)', async () => {
    await A.p.click('[data-testid="together-tab-friends"]');
    await A.p.click('[data-testid="together-add-friend"]');
    const code = (await text(A, '[data-testid="together-code"]')).trim();
    message = `הזמנה להיות חברים ב"לומדים יחד" במצוות+. הקוד: ${code}`;
  }, async () => /הקוד: [A-HJ-NP-Z2-9]{8}$/.test(message));

  await step('B pastes the WHOLE message – the code is found in it (was "3732KTR6")', async () => {
    await B.p.click('[data-testid="together-tab-friends"]');
    await B.p.locator('button:has-text("קיבלתי קוד")').first().click();
    await B.p.locator('[data-testid="together-code-input"]').fill(message);
  }, async () => (await text(B, '[data-testid="together-code-found"]')).includes(message.slice(-8)));

  await step('B sees a friend invitation from A and chooses, explicitly, to share learning', async () => {
    await B.p.click('button:has-text("המשך")');
    await pause(1500);
    await B.p.click('[data-testid="together-share-yes"]');
  }, async () => /אבי/.test(await text(B, '[aria-label="הזמנה להיות חברים"]')) && (await B.p.locator('[data-testid="together-accept-friend"]').isEnabled()));

  await step('friends – on both sides', async () => {
    await B.p.click('[data-testid="together-accept-friend"]');
    await pause(2000);
    await A.p.click('button[aria-label="חזרה"]');
    await pause(1500);
    await A.p.click('[data-testid="together-tab-friends"]');
    await pause(1500);
  }, async () => (await text(B, '[data-testid="together-friend"]')).includes('אבי') && (await text(A, '[data-testid="together-friend"]')).includes('בתיה'));

  await step('A shares learning too, and invites B to a challenge inside the app – no code to send', async () => {
    await A.p.click('[data-testid="together-share-learning"]');
    await pause(1500);
    await A.p.click('[data-testid="together-invite-friend"]');
    await pause(1000);
    // The new-challenge screen: learning, one friend (B already chosen) – then send.
    await A.p.click('[data-testid="together-new-create"]');
    await pause(1500);
  }, async () => /מחכה לבתיה בתוך האפליקציה/.test(await text(A, '[data-testid="together-invite-intro"]')));

  await step('B finds the invitation waiting and joins', async () => {
    await B.p.click('[data-testid="together-tab-challenges"]');
    for (let i = 0; i < 6 && !(await visible(B, '[data-testid="together-invitation"]')); i += 1) {
      await B.p.click('[data-testid="together-tab-friends"]');
      await openTogether(B);
      await B.p.click('[data-testid="together-tab-challenges"]');
    }
    await B.p.locator('[data-testid="together-invitation"] button').first().click();
    await pause(1500);
    await B.p.click('[data-testid="together-agree"]');
    await B.p.click('text=הצטרפות לאתגר');
    await pause(2500);
  }, async () => (await text(B, '[data-testid="together-partner"]')).includes('אבי'));

  await step('home of B: the running challenge – both progress bars and the time left – before the lists', async () => {
    await B.p.click('button[aria-label="חזרה"]').catch(() => undefined);
    await B.p.click('[aria-label="היום"]');
    await pause(3500);
  }, async () => {
    const t = await text(B, '[data-testid="home-together"]');
    const order = await B.p.evaluate(() => {
      const y = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
      return [y('[data-testid="home-level"]'), y('[data-testid="home-together"]')];
    });
    return /עם אבי/.test(t) && /נותרו \d+ ימים|נותר יום אחד|היום האחרון/.test(t) && /מתוך 3/.test(t) && order[0] >= 0 && order[0] < order[1];
  });
  await step('a tap on the card opens exactly that challenge; "חזרה" returns to home', async () => {
    await B.p.click('[data-testid="home-together-open"]');
    await pause(2500);
    const ok = (await text(B, '[data-testid="together-partner"]')).includes('אבי');
    await B.p.click('button[aria-label="חזרה"]');
    await pause(1200);
    if (!ok) throw new Error('the challenge did not open');
  }, async () => visible(B, '[data-testid="home-level"]'));

  await step('A records "למדתי" on הלכה יומית', async () => {
    await A.p.click('button[aria-label="חזרה"]');
    await pause(1500);
    await A.p.click('[data-testid="together-tab-challenges"]');
    await A.p.locator('[data-testid="together-card"]').first().click();
    await pause(2500);
    await A.p.click('text=ללימוד היום');
    await pause(1500);
    if (await visible(A, '[aria-label="הוספת מסלול: הלכה יומית"]')) await A.p.click('[aria-label="הוספת מסלול: הלכה יומית"]');
    // Recorded once a day: an earlier run of this script today already shows it as recorded.
    if (await visible(A, 'button[aria-label="למדתי: הלכה יומית"]')) await A.p.locator('button[aria-label="למדתי: הלכה יומית"]').click();
    await pause(4000); // sent a moment later
  }, async () => visible(A, 'text=נרשם היום ✓'));

  await step("B sees A's learning by name in the friends feed and gives יישר כוח on it", async () => {
    await openTogether(B); // B is on home since the home-card step
    await pause(1500);
    await B.p.click('[data-testid="together-tab-friends"]');
    await pause(2500);
    await B.p.locator('[data-testid="together-kudos"]:not([disabled])').first().click();
    await pause(2000);
  }, async () => /הלכה יומית/.test(await text(B, '[data-testid="together-friend"]')) && /שלחת יישר כוח לאבי על הלכה יומית/.test(await text(B, '[data-testid="together-notice"]')));

  await step('A opens "לומדים יחד": the big "שכוייח!" with confetti (nusach Ashkenaz) – who and for what', async () => {
    await openTogether(A);
    await A.p.locator('[data-testid="cheers-celebration"]').waitFor({ timeout: 60000 });
    await pause(1200);
  }, async () => (await text(A, '[data-testid="cheers-word"]')).includes('שכוייח') && /שכוייח מבתיה על הלכה יומית/.test(await text(A, '[data-testid="cheers-line"]')));
  await step('…and the recorded "שכוייח" plays (loaded and started; not on Shabbat or Yom Tov)', async () => {
    await pause(300);
  }, async () => {
    // Media is fetched in ranges (206) or whole (200); then play() must have started.
    const ok = sounds.some((x) => x.who === 'a' && [200, 206].includes(x.status)) && sounds.some((x) => x.who === 'a' && /^cheer-.*\.mp3$/.test(x.played ?? ''));
    if (!ok) console.log('sounds seen:', JSON.stringify(sounds));
    return ok;
  });

  await step('"תודה" – and the learning shows the cheer it received, prominently', async () => {
    await A.p.click('[data-testid="cheers-thanks"]');
    await pause(1500);
    await A.p.click('[data-testid="together-tab-friends"]');
    await pause(2000);
  }, async () => /קיבלת\s*1\s*שכוייח/.test(await text(A, '[data-testid="together-cheers-received"]')) && !(await visible(A, '[data-testid="cheers-celebration"]')));

  await step('offline: the friends and the challenge stay on screen, with the time of the last state', async () => {
    await A.ctx.setOffline(true);
    await A.p.click('[aria-label="היום"]');
    await pause(800);
    await openTogether(A);
    await pause(2500);
  }, async () => (await visible(A, '[data-testid="together-offline"]')) && (await A.p.locator('[data-testid="together-card"]').count()) >= 1 && !(await visible(A, 'text=מסכים ומשתתף')));
  await A.ctx.setOffline(false);
} finally {
  const vids = [await A.p.video()?.path(), await B.p.video()?.path()];
  await A.ctx.close();
  await B.ctx.close();
  await browser.close();
  try {
    process.kill(-preview.pid);
  } catch {}
  fs.rmSync(DIST, { recursive: true, force: true });
  if (vids[0] && vids[1]) {
    const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vids[1], '-i', vids[0], '-filter_complex', 'hstack=inputs=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(OUT, 'friends-two-users.mp4')]);
    if (f.status !== 0) console.error(String(f.stderr));
  }
  for (const d of ['raw-a', 'raw-b']) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
  fs.writeFileSync(path.join(OUT, 'demo.json'), JSON.stringify({ target: 'hosted Supabase staging', build: 'web staging build (VITE_SOCIAL, VITE_WEB_SQLITE, VITE_AUTH_PASSWORD) – Chromium 390×844 ×2, not phones', commit, steps }, null, 2));
  console.log(`Demo: ${steps.filter((s) => s.ok).length}/${steps.length} steps as expected${failures.length ? ` – FAIL ${failures.join(' | ')}` : ''}`);
  process.exit(failures.length ? 1 : 0);
}
