// Redesign (02.12.2026) – screenshots of the main screens in a production build, Chromium 390×844 (not a phone).
//   node scripts/e2e/redesign-shots.mjs [outDir]
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const ts = require('typescript');
require.extensions['.ts'] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 1, target: 9, esModuleInterop: true } }).outputText, f);
const { createFreshState, reducer } = require('../../src/store/state.ts');

const SHOTS = process.argv[2] ?? 'docs/redesign/screens';
fs.mkdirSync(SHOTS, { recursive: true });
const OUT = 'dist-redesign';
const b = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir'], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(b.stderr);
const proc = spawn('npx', ['vite', 'preview', '--outDir', OUT, '--port', '4187', '--strictPort'], { stdio: 'ignore', detached: true });
const URL = 'http://localhost:4187';
for (let i = 0; i < 80; i += 1) {
  try { if ((await fetch(URL)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
const NOW = new Date('2026-12-02T12:00:00+02:00').getTime();
const DAY = 86400000;
let s = reducer(createFreshState(NOW - 6 * DAY), {
  type: 'completeOnboarding',
  payload: { userName: 'נתנאל', dailyGoal: 5, profile: { gender: 'male', cityId: 'jerusalem' }, dateKey: '2026-11-26', habits: [{ id: 'three-prayers', perWeek: 7 }, { id: 'learn-daily', perWeek: 7 }, { id: 'blessings-20', perWeek: 7 }, { id: 'tefillin', perWeek: 7 }, { id: 'charity', perWeek: 7 }] },
});
s = { ...s, legacyPoints: 2300 };
s = reducer(s, { type: 'addAction', payload: { key: 'shacharit', dateKey: '2026-12-02', now: NOW - 3 * 3600000 } });
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Asia/Jerusalem', locale: 'he-IL' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.addInitScript({ path: 'scripts/e2e/fakedate.js' });
  await p.goto(URL);
  await p.evaluate(([n, st]) => { localStorage.clear(); localStorage.setItem('__fakeNow', String(n)); localStorage.setItem('mitzvot_plus_state_v1', JSON.stringify(st)); }, [NOW, s]);
  await p.reload();
  await p.waitForTimeout(900);
  await p.screenshot({ path: `${SHOTS}/01-home.png` });
  await p.screenshot({ path: `${SHOTS}/01b-home-full.png`, fullPage: true });
  await p.locator('[data-testid="roller-item"]').first().click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${SHOTS}/02-roller-turned.png` });
  for (const [tab, name] of [['library', '03-library'], ['progress', '04-progress'], ['friends', '05-friends'], ['calendar', '06-calendar']]) {
    await p.click(`[data-testid="tab-${tab}"]`);
    await p.waitForTimeout(600);
    await p.screenshot({ path: `${SHOTS}/${name}.png` });
  }
  await p.click('[data-testid="avatar"]');
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${SHOTS}/07-me.png` });
} finally {
  await browser.close();
  try { process.kill(-proc.pid); } catch {}
  fs.rmSync(OUT, { recursive: true, force: true });
}
