// Home, lighter (owner's request, 03.12.2026) – on a PRODUCTION build in Chromium at 390×844 (not a
// phone): the progress bar is prominent and comes right after the greeting; the roller follows it
// with nothing between; three big buttons open סידור, תהילים and the ברכון (the siddur's own texts),
// and opening records nothing; the bottom navigation keeps clear of the Android system buttons when
// the page is told how far it reaches under them (--nav-overlap, set by MainActivity).
//   node scripts/e2e/home-light.mjs [shotsDir]
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const ts = require('typescript');
require.extensions['.ts'] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText, f);
const { createFreshState, reducer } = require('../../src/store/state.ts');

const SHOTS = process.argv[2] ?? 'docs/redesign/home-light';
fs.mkdirSync(SHOTS, { recursive: true });
const failures = [];
const passed = [];
const check = (cond, name, detail = '') => {
  (cond ? passed : failures).push(name);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? ` – ${detail}` : ''}`);
};

const OUT = 'dist-home-light';
const b = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir'], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const proc = spawn('npx', ['vite', 'preview', '--outDir', OUT, '--port', '4189', '--strictPort'], { stdio: 'ignore', detached: true });
const URL = 'http://localhost:4189';
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(URL)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const NOW = new Date('2026-12-03T09:00:00+02:00').getTime();
const DAY = 86400000;
const base = () =>
  reducer(createFreshState(NOW - 6 * DAY), {
    type: 'completeOnboarding',
    payload: { userName: 'בודק', dailyGoal: 5, profile: { gender: 'male', cityId: 'jerusalem' }, dateKey: '2026-11-27', habits: [{ id: 'three-prayers', perWeek: 7 }, { id: 'learn-daily', perWeek: 7 }] },
  });

const browser = await chromium.launch();
async function open(state) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem', locale: 'he-IL', deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.addInitScript({ path: 'scripts/e2e/fakedate.js' });
  // Count the sounds the page plays (no speaker in CI).
  await p.addInitScript(() => {
    window.__played = [];
    const A = window.Audio;
    window.Audio = function (src) {
      const a = new A(src);
      a.play = () => {
        window.__played.push(String(src));
        return Promise.resolve();
      };
      return a;
    };
  });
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
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mitzvot_plus_state_v1')));
const top = (p, sel) => p.locator(sel).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

try {
  // 1. Order and prominence: progress → roller (nothing between) → the three books.
  {
    const { p, ctx } = await open(base());
    const level = await top(p, '[data-testid="home-level"]');
    const roller = await top(p, '[data-testid="habit-roller"]');
    const books = await top(p, '[data-testid="home-books"]');
    check(level < roller && roller < books, 'order: progress, then the roller, then סידור/תהילים/ברכון', `${level} ${roller} ${books}`);
    check(roller < 420, 'the roller starts high on the first screen', String(roller));
    const bar = await p.locator('[data-testid="home-level"] [role=progressbar]').boundingBox();
    check(bar && bar.height >= 12, 'the progress bar is prominent (thick)', bar ? `${bar.height}px` : 'missing');
    const fs = await p.locator('[data-testid="level-title"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    check(fs >= 18, 'the level title is large', `${fs}px`);
    for (const k of ['siddur', 'tehillim', 'birkon']) {
      const bx = await p.locator(`[data-testid="home-book-${k}"]`).boundingBox();
      check(bx && bx.height >= 96 && bx.width >= 96, `big button: ${k} (at least 96×96)`, bx ? `${Math.round(bx.width)}×${Math.round(bx.height)}` : 'missing');
    }
    check((await p.locator('text=רישום בדיעבד, בלי לחץ').count()) === 0 && (await p.locator('text=עוד לא נרשם היום').count()) === 0, 'no filler lines under the titles');
    await p.screenshot({ path: `${SHOTS}/01-home.png` });
    await p.screenshot({ path: `${SHOTS}/02-home-full.png`, fullPage: true });
    await ctx.close();
  }

  // 1b. The progress card without the week/streak line; the roller after "כללית מושלם": an open ring.
  {
    const { p, ctx } = await open(base());
    const card = (await p.locator('section[aria-label="ההתקדמות שלי"]').innerText()).replace(/\s+/g, ' ');
    check(!/ימי יעד|רצף/.test(card), 'progress card: no "השבוע: … ימי יעד" and no streak line', card);
    check((await p.locator('[data-testid="roller-center-label"]').innerText()).trim().length > 0, 'roller: the name of the domain in focus is written under its icon');
    const sizes = await p.locator('[data-testid="habit-roller"] button[aria-pressed]').evaluateAll((els) => els.map((e) => [e.getAttribute('aria-pressed'), Math.round(e.getBoundingClientRect().width), e.style.opacity]));
    const center = sizes.find((x) => x[0] === 'true')?.[1] ?? 0;
    const others = sizes.filter((x) => x[0] === 'false' && x[2] !== '0').map((x) => x[1]);
    check(center >= 150 && others.every((w) => w < center * 0.55), 'roller: the one in focus is large, the others smaller', JSON.stringify(sizes));
    const dash = await p.locator('[data-testid="roller-center"] svg circle').first().getAttribute('stroke-dasharray');
    const [a, c] = (dash ?? '0 0').split(' ').map(Number);
    check(a > 0 && a / c > 0.8 && a / c < 0.86, 'roller: the ring is open at the bottom (300° of 360°)', String(dash));
    await ctx.close();
  }

  // 1c. A domain's goal reached: confetti, "שכוייח!", the sound; the done mark is green; undo still works.
  {
    const s = reducer(createFreshState(NOW - 6 * DAY), {
      type: 'completeOnboarding',
      payload: { userName: 'בודק', dailyGoal: 5, profile: { gender: 'male', cityId: 'jerusalem' }, dateKey: '2026-11-27', habits: [{ id: 'gratitude', perWeek: 7 }, { id: 'chesed', perWeek: 7 }] },
    });
    const { p, ctx } = await open(s);
    await p.locator('[data-testid="habit-roller"] button[aria-label^="הכרת הטוב"]').click();
    await p.waitForTimeout(500);
    await p.click('[data-testid="roller-record"]');
    await p.locator('[data-testid="goal-burst"]').waitFor({ timeout: 4000 });
    check((await p.locator('[data-testid="goal-burst-word"]').innerText()).includes('שכוייח'), 'goal reached: "שכוייח!" appears');
    check((await p.locator('[data-testid="goal-burst"] span.absolute.top-0').count()) > 20, 'goal reached: confetti');
    const played = await p.evaluate(() => window.__played);
    check(played.length === 1 && /cheer/.test(played[0]), 'goal reached: the "שכוייח" recording plays once', JSON.stringify(played));
    const badge = await p.locator('[data-testid="roller-center"] [data-testid="roller-done"]').evaluate((el) => getComputedStyle(el).backgroundColor);
    check(/rgb\((3[0-9]|2[0-9]), 1[3-7][0-9], 1[0-1][0-9]\)/.test(badge) || badge.includes('31, 157, 107'), 'goal reached: the done mark is green', badge);
    // 03.12.2026 (owner): no pop-up card after an entry – one quiet line that names it, with "ביטול".
    const line = await p.locator('[data-testid="entry-line"]');
    const lineText = (await line.innerText()).replace(/\s+/g, ' ');
    const lineBox = await line.boundingBox();
    check(/נרשם: הכרת הטוב/.test(lineText) && !/נקוד|הרגלים היום|הבא:/.test(lineText) && lineBox.height <= 52, 'an entry shows one short line (no card, points or "הבא")', `${lineText} h=${lineBox.height}`);
    await p.screenshot({ path: `${SHOTS}/05-goal-burst.png` });
    await p.locator('[role=status] button[aria-label^="ביטול"]').first().click();
    await p.waitForTimeout(500);
    check((await stored(p)).logs.length === 0, 'goal reached: "ביטול" under the celebration still works');
    await p.waitForTimeout(2600);
    check((await p.locator('[data-testid="goal-burst"]').count()) === 0, 'goal reached: the celebration goes away by itself');
    // A plain entry (no goal reached) has no celebration; sound off → silence.
    await p.evaluate(() => localStorage.setItem('mitzvot_cheer_sound', 'off'));
    await p.click('[data-testid="roller-record"]');
    await p.locator('[data-testid="goal-burst"]').waitFor({ timeout: 4000 });
    check((await p.evaluate(() => window.__played.length)) === 1, 'sound setting off: the celebration is silent');
    await ctx.close();
  }

  // 2. The books open their texts; opening records nothing.
  {
    const { p, ctx } = await open(base());
    await p.click('[data-testid="home-book-birkon"]');
    await p.locator('[data-testid="birkon-list"]').waitFor();
    const list = (await p.locator('[data-testid="birkon-list"]').innerText()).replace(/\s+/g, ' ');
    check(/ברכת המזון/.test(list) && /בורא נפשות/.test(list) && !/שחרית/.test(list), 'ברכון: the siddur\'s blessings after food, and not the whole siddur', list);
    check((await p.locator('h1', { hasText: 'ברכון' }).count()) >= 1, 'ברכון: titled "ברכון"');
    await p.screenshot({ path: `${SHOTS}/03-birkon.png` });
    await p.locator('[data-testid="birkon-list"] button', { hasText: 'ברכת המזון' }).click();
    await p.locator('.reader-text, [data-testid="reader-text"], section[aria-label]').first().waitFor();
    check((await p.locator('h1', { hasText: 'ברכת המזון' }).count()) >= 1, 'ברכון: ברכת המזון opens');
    await p.locator('button[aria-label^="חזרה"]').first().click();
    check(await p.locator('[data-testid="birkon-list"]').isVisible(), 'ברכון: "back" returns to the ברכון list');
    check((await stored(p)).logs.length === 0, 'opening the ברכון records nothing');
    await ctx.close();
  }
  {
    const { p, ctx } = await open(base());
    await p.click('[data-testid="home-book-siddur"]');
    await p.locator('h1', { hasText: 'סידור' }).first().waitFor();
    check((await p.locator('button', { hasText: 'שחרית לימות החול' }).count()) === 1, 'סידור: the whole siddur opens');
    await ctx.close();
  }
  {
    const { p, ctx } = await open(base());
    await p.click('[data-testid="home-book-tehillim"]');
    await p.locator('h1', { hasText: 'תהילים' }).first().waitFor();
    check((await stored(p)).logs.length === 0, 'תהילים: opens, records nothing');
    await ctx.close();
  }

  // 3. Android: when the WebView reaches under the system buttons, the navigation keeps clear of them.
  {
    const { p, ctx } = await open(base());
    const navBottomPad = () => p.locator('nav[aria-label="ניווט ראשי"]').evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
    const before = await navBottomPad();
    await p.evaluate(() => document.documentElement.style.setProperty('--nav-overlap', '48px'));
    const after = await navBottomPad();
    check(after - before === 48, 'the bottom navigation is lifted by the measured overlap (48px)', `${before} → ${after}`);
    await p.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px'));
    check((await navBottomPad()) === after, 'an inset reported twice is not added twice', String(await navBottomPad()));
    await p.screenshot({ path: `${SHOTS}/04-nav-overlap-48.png` });
    await ctx.close();
  }
} catch (e) {
  failures.push(`exception: ${e.message.split('\n')[0]}`);
  console.log('FAIL exception', e.message.split('\n')[0]);
} finally {
  await browser.close();
  try {
    process.kill(-proc.pid);
  } catch {}
  fs.rmSync(OUT, { recursive: true, force: true });
}
console.log(`home light: ${passed.length} passed, ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
