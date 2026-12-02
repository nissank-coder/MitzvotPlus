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
  it('on a level boundary the bar starts at 0; the top level never says "0 more points"', () => {
    expect(levelInfo(1500)).toMatchObject({ level: 3, inLevel: 0, progress: 0 });
    const top = levelInfo(80_000);
    expect(top.isMax).toBe(true);
    expect(levelSentence(top)).not.toMatch(/עוד 0/);
    expect(levelSentence(top)).toMatch(/השלמת את כל הרמות/);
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
