// Design v2.1 – the first acceptance check of the handoff, in the real app on a PRODUCTION build, in
// Chromium at 390×844 (not a phone): reading opens and records nothing; "קראתי" records once (a fast
// double tap too); what moved is shown; "ביטול הרישום" takes back the goal, the challenge and the
// points; the bookmark brings the reader back. The "תהילים יחד" line needs an account and the server –
// shown in the staging demo (scripts/demo/group-demo.mjs), not here. Also: 100 ברכות (three numbers,
// "תיקון"), שמירת הלשון (restart wording, start-time correction with undo, the home switch) and one
// celebration with lines.
//   node scripts/e2e/reader-flow.mjs [shotsDir]
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const ts = require('typescript');
require.extensions['.ts'] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText, f);
const { createFreshState, reducer } = require('../../src/store/state.ts');

const SHOTS = process.argv[2] ?? 'docs/redesign/v21-screens';
fs.mkdirSync(SHOTS, { recursive: true });
const failures = [];
const passed = [];
const check = (cond, name, detail = '') => {
  (cond ? passed : failures).push(name);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? ` – ${detail}` : ''}`);
};

const OUT = 'dist-reader';
const b = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir'], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const proc = spawn('npx', ['vite', 'preview', '--outDir', OUT, '--port', '4187', '--strictPort'], { stdio: 'ignore', detached: true });
const URL = 'http://localhost:4187';
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(URL)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const NOW = new Date('2026-12-02T12:00:00+02:00').getTime();
const DAY = 86400000;
const base = () =>
  reducer(createFreshState(NOW - 6 * DAY), {
    type: 'completeOnboarding',
    payload: { userName: 'בודק', dailyGoal: 5, profile: { gender: 'male', cityId: 'jerusalem' }, dateKey: '2026-11-26', habits: [{ id: 'tehillim', perWeek: 7 }, { id: 'learn-daily', perWeek: 7 }] },
  });

const browser = await chromium.launch();
async function open(state) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem', locale: 'he-IL', deviceScaleFactor: 2 });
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
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mitzvot_plus_state_v1') ?? '{}'));
const tehillimLogs = async (p) => ((await stored(p)).logs ?? []).filter((l) => l.actionKey === 'tehillim').length;
const points = async (p) => ((await stored(p)).logs ?? []).reduce((s, l) => s + Math.max(0, l.points ?? 0), 0);

try {
  {
    // 1–4: home → "לקריאה" → "קראתי את המזמור" → what moved → "ביטול הרישום".
    let s = base();
    s = reducer(s, { type: 'joinChallenge', payload: { definitionId: 'C10', now: NOW - DAY }, dateKey: '2026-12-01' });
    const { p, ctx } = await open(s);
    const card = p.locator('[data-testid="roller-record"]');
    // Turn the roller to the tehillim card through "כל התחומים".
    await p.click('[data-testid="all-domains-open"]');
    await p.locator('[data-testid="all-domains"] button[aria-label^="תהילים"]').click();
    await p.waitForTimeout(500);
    check((await card.innerText()).includes('לקריאה'), 'home: the tehillim card says "לקריאה"', await card.innerText());
    const before = await points(p);
    await card.click();
    await p.waitForTimeout(800);
    check((await p.locator('[data-testid="tehillim-read"]').count()) === 1 && (await tehillimLogs(p)) === 0, '1. "לקריאה" opens today\'s portion – nothing is recorded');
    await p.screenshot({ path: `${SHOTS}/v21-reader-open.png` });
    await p.locator('[data-testid="tehillim-read"]').dblclick();
    await p.waitForTimeout(900);
    check((await tehillimLogs(p)) === 1, '2. "קראתי" records once – a double tap does not record again', String(await tehillimLogs(p)));
    const panel = await p.locator('[data-testid="logged-panel"]').innerText().catch(() => '');
    check(/נרשם:/.test(panel) && /יעד התהילים היומי הושלם/.test(panel) && /פרקי תהילים: \d+ מתוך 10/.test(panel) && /נוספו \d+ נקודות/.test(panel), '3. the panel says what moved: the tehillim goal, the personal challenge and the points', panel);
    await p.screenshot({ path: `${SHOTS}/v21-reader-logged.png` });
    const after = await points(p);
    check(after > before, '…the points grew', `${before} → ${after}`);
    await p.click('[data-testid="logged-undo"]');
    await p.waitForTimeout(800);
    check((await tehillimLogs(p)) === 0 && (await points(p)) === before && (await p.locator('[data-testid="tehillim-read"]').innerText()).includes('קראתי'), '4. "ביטול הרישום" takes back the entry, the goal and the points');
    // Bookmark → "המשך קריאה".
    await p.click('[data-testid="tehillim-bookmark"]');
    await p.click('button[aria-label="חזרה"]').catch(() => {});
    await p.waitForTimeout(500);
    await p.goto(URL);
    await p.waitForTimeout(600);
    await p.evaluate(() => (location.hash = ''));
    const bm = (await stored(p)).settings?.tehillimBookmark;
    check(bm && bm.label, 'the bookmark is kept on the device', JSON.stringify(bm));
    await ctx.close();
  }
  {
    // The bookmark from the list.
    let s = base();
    s = { ...s, settings: { ...s.settings, tehillimBookmark: { ranges: [{ from: 23, to: 23 }], label: 'כג', at: NOW } } };
    const { p, ctx } = await open(s);
    await p.click('[data-testid="tab-library"]').catch(() => {});
    await p.locator('button', { hasText: 'תהילים' }).first().click();
    await p.waitForTimeout(800);
    check(/המשך קריאה/.test(await p.locator('[data-testid="tehillim-continue"]').innerText().catch(() => '')), 'the list offers "המשך קריאה: תהילים כג"');
    await p.click('[data-testid="tehillim-continue"]');
    await p.waitForTimeout(600);
    check((await p.locator('[data-testid="tehillim-read"]').innerText()).includes('קראתי את המזמור') && (await tehillimLogs(p)) === 0, '…it opens that psalm, and records nothing');
    await ctx.close();
  }
  {
    // 100 ברכות: three numbers; "תיקון" keeps the count.
    let s = base();
    for (let i = 0; i < 3; i += 1) s = reducer(s, { type: 'addAction', payload: { key: 'blessing', category: 'other', now: NOW - 3600000 + i, dateKey: '2026-12-02' } });
    const { p, ctx } = await open(s);
    await p.click('[data-testid="tab-library"]').catch(() => {});
    await p.locator('button', { hasText: '100 ברכות' }).first().click();
    await p.waitForTimeout(700);
    const nums = await p.locator('[data-testid="blessings-numbers"]').innerText();
    check(/נספרו היום\s*3/.test(nums) && /היעד האישי\s*100/.test(nums) && /נקודות משחק/.test(nums), '100 ברכות: three separate numbers – counted, personal goal, game points', nums.replace(/\n/g, ' '));
    await p.screenshot({ path: `${SHOTS}/v21-blessings.png` });
    await p.locator('[data-testid="blessing-fix"]').first().click();
    await p.locator('[data-testid="blessing-fix-sheet"] button', { hasText: 'ברכת הנהנין' }).click().catch(async () => p.locator('[data-testid="blessing-fix-sheet"] button:not([disabled])').first().click());
    await p.waitForTimeout(700);
    const logs = ((await stored(p)).logs ?? []).filter((l) => l.kind === 'blessing');
    check(logs.length === 3 && logs.some((l) => l.category && l.category !== 'other'), '"תיקון" changes the kind of one entry – the count stays 3', JSON.stringify(logs.map((l) => l.category)));
    await ctx.close();
  }
  {
    // שמירת הלשון: restart wording, start-time correction with undo, the home switch.
    let s = base();
    s = reducer(s, { type: 'startSpeech', now: NOW - 2 * 3600000 });
    const { p, ctx } = await open(s);
    await p.click('[data-testid="tab-library"]').catch(() => {});
    await p.locator('button', { hasText: 'שמירת הלשון' }).first().click();
    await p.waitForTimeout(700);
    check((await p.locator('[data-testid="speech-restart"]').innerText()) === 'התחלה מחדש', 'שמירת הלשון: the button says "התחלה מחדש"');
    await p.click('[data-testid="speech-fix"]');
    await p.fill('[data-testid="speech-fix-input"]', '2026-12-02T08:00');
    await p.click('[data-testid="speech-fix-save"]');
    await p.waitForTimeout(500);
    const since = (await stored(p)).speech?.since;
    check(since === new Date('2026-12-02T08:00:00+02:00').getTime() && /זמן ההתחלה תוקן/.test(await p.locator('[data-testid="speech-undo"]').innerText()), '"תיקון זמן ההתחלה" moves the start, and offers "ביטול"', String(since));
    await p.screenshot({ path: `${SHOTS}/v21-speech.png` });
    await p.locator('[data-testid="speech-undo"] button').click();
    await p.waitForTimeout(400);
    check((await stored(p)).speech?.since === NOW - 2 * 3600000, '…"ביטול" restores the start');
    await p.fill('[data-testid="speech-fix-input"]', '2026-12-03T08:00').catch(() => {});
    await p.click('[data-testid="speech-fix"]');
    await p.fill('[data-testid="speech-fix-input"]', '2026-12-02T13:00');
    await p.click('[data-testid="speech-fix-save"]');
    check(/בעתיד/.test(await p.locator('[role="alert"]').innerText().catch(() => '')), 'a start in the future is refused, with the reason');
    await p.click('[data-testid="speech-on-home"]');
    await p.waitForTimeout(300);
    check((await stored(p)).settings?.speechOnHome === false, 'the counter can be hidden from home');
    await ctx.close();
  }
  {
    // One celebration: a goal and an achievement from the same entry are lines of one message.
    let s = base();
    const { p, ctx } = await open(s);
    await p.click('[data-testid="all-domains-open"]');
    await p.locator('[data-testid="all-domains"] button[aria-label^="לימוד"]').first().click();
    await p.waitForTimeout(400);
    await p.locator('[data-testid="roller-record"]').click();
    await p.waitForTimeout(600);
    const statuses = await p.locator('[role="status"]').count();
    check(statuses <= 1, 'one message at a time (never a stack of toasts)', String(statuses));
    await ctx.close();
  }
} catch (e) {
  failures.push(`exception: ${e.message}`);
  console.log(`FAIL exception: ${e.stack}`);
} finally {
  await browser.close();
  try {
    process.kill(-proc.pid);
  } catch {}
}
console.log(`reader flow: ${passed.length} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
