// UX round (review of 02.12.2026) – the personal part, in the real app on a PRODUCTION build, in
// Chromium at 390×844 (not a phone). The social part runs against hosted staging with two accounts:
// scripts/demo/friends-demo.mjs --out docs/home-ux/social-demo. Reminders are delivered only by the
// phone; here only "the web says so and offers nothing" is checked – the phone check is on the owner's
// list (docs/home-ux/ACCEPTANCE_HE.md).
//   node scripts/e2e/round-ux.mjs
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const ts = require('typescript');
require.extensions['.ts'] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText, f);
const { createFreshState, reducer } = require('../../src/store/state.ts');

const SHOTS = 'docs/home-ux/screens';
fs.mkdirSync(SHOTS, { recursive: true });
const failures = [];
const passed = [];
const check = (cond, name, detail = '') => {
  (cond ? passed : failures).push(`${name}${!cond && detail ? ` – ${detail}` : ''}`);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? ` – ${detail}` : ''}`);
};

const OUT = 'dist-ux';
const b = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir'], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const proc = spawn('npx', ['vite', 'preview', '--outDir', OUT, '--port', '4185', '--strictPort'], { stdio: 'ignore', detached: true });
const URL = 'http://localhost:4185';
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(URL)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const NOW = new Date('2026-12-02T12:00:00+02:00').getTime(); // Wednesday
const DAY = 86400000;
const base = (legacyPoints = 2300) => ({
  ...reducer(createFreshState(NOW - 6 * DAY), {
    type: 'completeOnboarding',
    payload: { userName: 'בודק', dailyGoal: 5, profile: { gender: 'male', cityId: 'jerusalem' }, dateKey: '2026-11-26', habits: [{ id: 'learn-daily', perWeek: 7 }, { id: 'three-prayers', perWeek: 7 }] },
  }),
  legacyPoints,
});
const join = (s, id, at = NOW - 2 * DAY, dateKey = '2026-11-30') => reducer(s, { type: 'joinChallenge', payload: { definitionId: id, now: at }, dateKey });
const add = (s, key, dateKey, at) => reducer(s, { type: 'addAction', payload: { key, dateKey, now: at } });

const browser = await chromium.launch();
async function open(state) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem', locale: 'he-IL' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.addInitScript({ path: 'scripts/e2e/fakedate.js' });
  await p.goto(URL);
  await p.evaluate(([n, s]) => {
    localStorage.clear();
    localStorage.setItem('__fakeNow', String(n));
    localStorage.setItem('mitzvot_plus_state_v1', JSON.stringify(s));
  }, [NOW, state]);
  await p.reload();
  await p.waitForTimeout(800);
  return { p, ctx };
}
const text = (p, sel) => p.locator(sel).first().innerText().catch(() => '');
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png` });
const pointsLeft = async (p) => Number((await text(p, '[data-testid="level-next"]')).replace(/[^\d]/g, ''));

try {
  // 1. Home: one level term, the bar inside the current level, before the next step.
  {
    const { p, ctx } = await open(join(base(), 'C04'));
    const level = await text(p, '[data-testid="home-level"]');
    check(/רמת התמדה 3/.test(level) && /עוד 1,200 נקודות לרמה הבאה/.test(level), '2,300 points: "רמת התמדה 3", "עוד 1,200 נקודות לרמה הבאה"', level);
    const lname = await text(p, '[data-testid="level-name"]');
    check(lname === 'בונים שגרה' && !/דרגה|נאמן|משתדל|עובד ה/.test(await p.locator('main').innerText()), 'one level term; the level name is the stage of the routine ("בונים שגרה"), never about the person', lname);
    const aria = await p.locator('[data-testid="home-level"] [role="progressbar"], [data-testid="home-level"] [aria-valuenow]').first().getAttribute('aria-label').catch(() => '');
    check(/800 מתוך 2000/.test(aria ?? ''), 'the bar is the way inside level 3: 800 of 2,000 (accessible label)', aria ?? '');
    const order = await p.evaluate(() => {
      const y = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
      return [y('[data-testid="home-level"]'), y('[data-testid="habit-roller"]')];
    });
    check(order[0] >= 0 && order[0] < order[1], 'order: personal progress, then the habit roller (redesign)');
    const center = await p.locator('[data-testid="roller-center"]').getAttribute('aria-label');
    check(/^לימוד יומי/.test(center ?? ''), 'the roller starts on the recommended step (the habit that moves the active challenge)', center ?? '');
    check(!(await p.locator('[data-testid="reminder-offer"]').count()), 'web: no reminder offer (nothing can be delivered)');
    await shot(p, '01-home-level');

    // 2. Record the next step: the message names the challenge it moved and the real points; the bar rises.
    const before = await pointsLeft(p);
    await p.locator('[data-testid="roller-record"]').click();
    await p.waitForTimeout(700);
    const toast = await p.locator('[role="status"]').filter({ hasText: 'נקודות' }).first().innerText().catch(() => '');
    const gained = Number((/נוספו (\d+) נקודות/.exec(toast) ?? [])[1]);
    const after = await pointsLeft(p);
    check(/זמן לתורה: 1 מתוך 3/.test(toast), 'the message names the challenge the entry moved: "זמן לתורה: 1 מתוך 3"', toast);
    check(gained > 0 && before - after === gained, `the points in the message are the points added to the bar (${gained}: ${before} → ${after})`, toast);
    await shot(p, '02-recorded-bar-rises');

    // 3. Undo: the entry and its points go, the bar returns.
    await p.locator('[role="status"] button', { hasText: 'ביטול' }).first().click();
    await p.waitForTimeout(700);
    check((await pointsLeft(p)) === before, 'undo: the bar is back where it was', String(await pointsLeft(p)));
    await shot(p, '03-undo-bar-back');
    await ctx.close();
  }

  // 4. Encouragement in context: one more entry finishes a challenge.
  {
    let s = join(base(), 'C04', NOW - 4 * DAY, '2026-11-28');
    s = add(s, 'torahStudy', '2026-11-29', NOW - 3 * DAY);
    s = add(s, 'torahStudy', '2026-11-30', NOW - 2 * DAY);
    const { p, ctx } = await open(s);
    const cheer = await text(p, '[data-testid="home-encouragement"]');
    check(cheer === 'זמן לתורה: עוד אחד להשלמת האתגר', 'encouragement names the real state: "זמן לתורה: עוד אחד להשלמת האתגר"', cheer);
    const alts = await p.locator('[data-testid="home-alternatives"] button').count();
    check(alts <= 2, `at most two short alternatives (${alts})`);
    await shot(p, '04-home-encouragement');
    await ctx.close();
  }

  // 5. Progress: the same calculation, with the total and the explanation.
  {
    const { p, ctx } = await open(base());
    await p.click('[data-testid="tab-progress"]');
    await p.waitForTimeout(600);
    const card = await text(p, '[data-testid="progress-level"]');
    check(/רמת התמדה 3/.test(card) && /סך הכול 2,300 נקודות/.test(card) && /800 מתוך 2,000 נקודות בדרך לרמה 4/.test(card) && /עוד 1,200/.test(card), 'progress screen: same level, total 2,300, 800 of 2,000 on the way to level 4', card);
    await shot(p, '05-progress-level');
    await ctx.close();
  }

  // 6. No top level any more (owner, 02.12.2026: always room to grow) – never "עוד 0".
  {
    const { p, ctx } = await open(base(80000));
    const level = await text(p, '[data-testid="home-level"]');
    check(/רמת התמדה 10/.test(level) && /נר תמיד/.test(level) && /עוד 20,000 נקודות לרמה הבאה/.test(level) && !/עוד 0/.test(level), '80,000 points: level 10 "נר תמיד", 20,000 more to level 11 – growth goes on', level);
    await ctx.close();
  }

  // 7. The catalog: by topic, at most three suggestions, "הצעה אחרת", no group placeholder.
  {
    const { p, ctx } = await open(add(base(), 'torahStudy', '2026-12-01', NOW - DAY));
    await p.click('[data-testid="tab-progress"]');
    await p.click('[data-testid="seg-tracks"]');
    await p.waitForTimeout(700);
    const firstSet = await p.locator('[data-testid="challenge-suggested"]').allInnerTexts();
    check(firstSet.length >= 1 && firstSet.length <= 3, `at most three suggestions (${firstSet.length})`);
    check(/זמן לתורה|לימוד/.test(firstSet[0] ?? ''), 'a learner who learned this week is offered a learning challenge first', firstSet[0] ?? '');
    await shot(p, '06-catalog-suggestions');
    await p.click('[data-testid="suggest-other"]');
    await p.waitForTimeout(400);
    const second = await p.locator('[data-testid="challenge-suggested"]').allInnerTexts();
    check(second[0] !== firstSet[0], '"הצעה אחרת" shows another suggestion first');
    const page = await p.locator('main').innerText();
    check(!/בקרוב/.test(page), 'no "בקרוב" group placeholder offered as a personal option');
    for (const t of ['הרגלים', 'לימוד', 'ברכות', 'עשייה', 'תהילים']) check(page.includes(t), `topic shown: ${t}`);
    await ctx.close();
  }

  // 8. Reminders on the web: said honestly, no switch that does nothing, no permission prompt.
  {
    const { p, ctx } = await open(base());
    await p.click('[data-testid="avatar"]');
    await p.waitForTimeout(600);
    const row = await p.locator('text=תזכורת יומית').first().locator('xpath=ancestor::*[self::div or self::button][1]').innerText().catch(() => '');
    check(/זמין באפליקציה בטלפון/.test(row), 'profile: "תזכורת יומית – זמין באפליקציה בטלפון"', row);
    check((await p.locator('[role="switch"][aria-label="תזכורת יומית"]').count()) === 0, 'web: no reminder switch that would do nothing');
    await p.locator('text=תזכורת יומית').first().scrollIntoViewIfNeeded();
    await shot(p, '07-profile-reminder-web');
    await ctx.close();
  }
} finally {
  await browser.close();
  try {
    process.kill(-proc.pid);
  } catch {}
  fs.rmSync(OUT, { recursive: true, force: true });
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync('docs/home-ux/personal-results.json', JSON.stringify({ build: 'production web build – Chromium 390×844, not a phone', commit, passed, failures }, null, 2));
  console.log(`UX round: ${passed.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
}
