import { describe, expect, it } from 'vitest';
import { levelInfo } from '../lib/progress';
import { levelSentence } from '../components/LevelBar';
import { leadTogether } from '../components/TogetherHomeCard';
import type { Mine, MyChallenge } from '../backend/together';

/** Review of 02.12.2026 – the home screen's level bar and its "לומדים יחד" card. */
describe('the persistence level bar', () => {
  it('the bar is the way inside the current level (example of the review: 2,300 points)', () => {
    const l = levelInfo(2300);
    expect(l).toMatchObject({ level: 3, inLevel: 800, span: 2000, toNext: 1200, total: 2300 });
    expect(l.progress).toBeCloseTo(0.4);
    expect(levelSentence(l)).toBe('עוד 1,200 נקודות לרמה הבאה');
  });
  it('on a level boundary the bar starts at 0; there is always a next level, never "0 more points"', () => {
    expect(levelInfo(1500)).toMatchObject({ level: 3, inLevel: 0, progress: 0, name: 'בונים שגרה' });
    const high = levelInfo(80_000);
    expect(high).toMatchObject({ level: 10, isMax: false, toNext: 20_000 });
    expect(levelSentence(high)).toBe('עוד 20,000 נקודות לרמה הבאה');
    for (let p = 0; p < 2_000_000; p += 997) expect(levelInfo(p).toNext).toBeGreaterThan(0);
  });
});

const ch = (over: Partial<MyChallenge>): MyChallenge => ({
  id: 'c', definition: 'learn-3-of-7', state: 'active', startDate: '2026-12-01', endDate: '2026-12-07', target: 3, days: 7, createdByMe: true, invite: null, ...over,
});
describe('the home card picks one leading item by a fixed rule', () => {
  const today = '2026-12-03';
  it('an invitation that waits for an answer comes first; the rest are counted', () => {
    const mine: Mine = { invitations: [{ code: 'ABCD2345', inviter: 'דן', expiresAt: '', friend: true }], challenges: [ch({ id: 'a' })] };
    expect(leadTogether(mine, today)).toEqual({ lead: { kind: 'invitation', code: 'ABCD2345', inviter: 'דן', friend: true }, others: 1 });
  });
  it('then the running challenge that ends first', () => {
    const mine: Mine = { invitations: [], challenges: [ch({ id: 'late', endDate: '2026-12-09' }), ch({ id: 'soon', endDate: '2026-12-05' })] };
    const r = leadTogether(mine, today);
    expect(r.lead.kind === 'active' && r.lead.challenge.id).toBe('soon');
    expect(r.others).toBe(1);
  });
  it('then a challenge that ended in the last days (its result), else my waiting invitation, else none', () => {
    expect(leadTogether({ invitations: [], challenges: [ch({ id: 'f', state: 'finished', endDate: '2026-12-01' })] }, today).lead.kind).toBe('finished');
    expect(leadTogether({ invitations: [], challenges: [ch({ id: 'old', state: 'finished', endDate: '2026-11-20' })] }, today).lead.kind).toBe('none');
    expect(leadTogether({ invitations: [], challenges: [ch({ id: 'p', state: 'pending', startDate: null, endDate: null })] }, today).lead.kind).toBe('waiting');
    expect(leadTogether(null, today)).toEqual({ lead: { kind: 'none' }, others: 0 });
  });
});

import { CHALLENGES, suggestChallenges, topicOf } from '../lib/challenges';
import { encouragement, habitAdvances } from '../lib/encourage';

describe('suggestions by a documented rule (no service, nothing uploaded)', () => {
  const personal = CHALLENGES.filter((c) => c.scope === 'personal');
  const signals = (over: Partial<Parameters<typeof suggestChallenges>[1]> = {}) => ({
    habitDomains: new Set<string>(['learning']), recentLearningDays: 2, recentBlessingDays: 0, recentTehillim: 0, completedIds: new Set<string>(), ...over,
  });
  it('a learner who learned this week gets a learning challenge they can finish first; at most three', () => {
    const s = suggestChallenges(personal, signals());
    expect(s).toHaveLength(3);
    expect(s[0]!.id).toBe('C04');
  });
  it('"הצעה אחרת" shows the next ones; a completed challenge is not favoured over a new one', () => {
    expect(suggestChallenges(personal, signals(), 3, 1)[0]!.id).not.toBe('C04');
    expect(suggestChallenges(personal, signals({ completedIds: new Set(['C04']) }))[0]!.id).not.toBe('C04');
  });
  it('the old group placeholder (C12) is never offered as a personal option', () => {
    expect(personal.some((c) => c.id === 'C12')).toBe(false);
    expect(topicOf({ id: 'C10' })).toBe('tehillim');
  });
});

describe('encouragement by context', () => {
  const lvl = levelInfo(450);
  it('one more step to finish a challenge comes first; near the next level second; else nothing', () => {
    expect(encouragement({ activeChallenges: [{ def: { id: 'C04', title: 'זמן לתורה', unit: 'ימי לימוד' }, value: 2, target: 3, daysLeft: 3 }], level: lvl, todayGoalMet: false })).toBe('זמן לתורה: עוד אחד להשלמת האתגר');
    expect(encouragement({ activeChallenges: [], level: lvl, todayGoalMet: false })).toBe('עוד 50 נקודות לרמה הבאה. ההתקדמות כבר נראית');
    expect(encouragement({ activeChallenges: [], level: levelInfo(10), todayGoalMet: false })).toBeNull();
  });
  it('a learning habit moves a learning challenge; a blessing habit does not', () => {
    expect(habitAdvances('learning', 'learn-daily', ['C04'])).toBe(true);
    expect(habitAdvances('blessings', 'blessings-20', ['C04'])).toBe(false);
  });
});
