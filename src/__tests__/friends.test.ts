import { beforeEach, describe, expect, it } from 'vitest';
import { accountApi } from '../backend/account';
import { cheerWord, extractCode, learningTitle } from '../backend/together';
import { clearSnapshot, readSnapshot, writeSnapshot } from '../backend/togetherCache';
import { cheersLine } from '../components/CheersCelebration';
import { outcomeText, togetherRank } from '../screens/TogetherScreen';

/** After the first two-phone test (28.11.2026): the fixes and the friends' parts the app computes itself. */
describe('friends and cheers – on the device', () => {
  it('the code is found in a pasted invitation message – the digits of the sentence are not taken (was "3732KTR6")', () => {
    expect(extractCode('הזמנה ל"לומדים יחד" במצוות+: 3 ימי לימוד בתוך 7 ימים. הקוד: 32KTR6GA')).toBe('32KTR6GA');
    expect(extractCode('הזמנה להיות חברים ב"לומדים יחד" במצוות+. הקוד: 32ktr6ga')).toBe('32KTR6GA');
    expect(extractCode(' 32KT-R6GA ')).toBe('32KTR6GA');
    expect(extractCode('32k')).toBe('32K'); // still typing: kept as typed
  });

  it('the cheer is said in the user\'s tradition: שכוייח in nusach Ashkenaz, יישר כוח otherwise', () => {
    expect(cheerWord('ashkenaz')).toBe('שכוייח');
    expect(cheerWord('sefard')).toBe('יישר כוח');
    expect(cheerWord('edot')).toBe('יישר כוח');
  });

  it('a friend sees the name of the learning only – from fixed lists', () => {
    expect(learningTitle('learningTrack', 'dailyHalacha')).toBe('הלכה יומית');
    expect(learningTitle('learningTrack', 'dafyomi')).toBe('דף יומי');
    expect(learningTitle('torahStudy', null)).toBe('לימוד תורה');
    expect(learningTitle('learningTrack', 'something-new')).toBe('לימוד יומי');
  });

  it('the celebration says from whom and for what – without a gendered verb', () => {
    const one = [{ kind: 'learning' as const, id: 'l1', from: 'ניסן2', at: '', seen: false, day: '2026-11-28', action: 'learningTrack', track: 'dailyHalacha' }];
    expect(cheersLine(one, 'שכוייח')).toBe('שכוייח מניסן2 על הלכה יומית');
    const two = [...one, { kind: 'challenge' as const, id: 'c1', from: 'ניסן2', at: '', seen: false, day: '2026-11-28' }];
    expect(cheersLine(two, 'יישר כוח')).toBe('יישר כוח פעמיים מניסן2');
    const three = [...two, { kind: 'challenge' as const, id: 'c2', from: 'דוד', at: '', seen: false, day: '2026-11-28' }];
    expect(cheersLine(three, 'שכוייח')).toBe('שכוייח 3 פעמים מניסן2 ודוד');
  });

  it('0–0 is a tie by the rule but said as it is; the rank for challenges completed together', () => {
    expect(outcomeText({ outcome: 'tie' }, 0, 'ב')).toBe('הפעם אף אחד מכם לא רשם ימי לימוד באתגר');
    expect(outcomeText({ outcome: 'tie' }, 2, 'ב')).toMatch(/שוויון/);
    expect(outcomeText({ outcome: 'second' }, 1, 'בתיה')).toBe('בתיה צבר יותר ימי לימוד הפעם');
    expect([0, 1, 3, 7, 15].map(togetherRank)).toEqual([null, 'צעד ראשון יחד', 'חברותא', 'חברותא קבועה', 'עמוד של לימוד']);
  });
});

describe('without a network', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  });

  it('the last confirmed state of "לומדים יחד" is kept per account, merged, and removed with the account', () => {
    writeSnapshot('u1', { mine: { challenges: [], invitations: [] } }, 1000);
    writeSnapshot('u1', { progress: { c1: { state: 'unavailable' } } }, 2000);
    writeSnapshot('u1', { progress: { c2: { state: 'unavailable' } } }, 3000);
    const s = readSnapshot('u1');
    expect(s?.savedAt).toBe(3000);
    expect(Object.keys(s?.progress ?? {})).toEqual(['c1', 'c2']);
    expect(s?.mine?.challenges).toEqual([]);
    expect(readSnapshot('u2')).toBeNull(); // another account sees nothing of it
    clearSnapshot('u1');
    expect(readSnapshot('u1')).toBeNull();
  });

  it('an expired session that cannot be renewed offline still names the stored user; the last consent is used (the test of 28.11)', async () => {
    const stored = { access_token: 'x', user: { id: 'user-1', email: 'a@example.com' } };
    let online = true;
    const sb = {
      auth: {
        storage: { getItem: () => JSON.stringify(stored) },
        storageKey: 'session',
        getSession: async () =>
          online
            ? { data: { session: stored }, error: null }
            : { data: { session: null }, error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 }) },
      },
      from: () => ({
        select: () => ({
          single: async () =>
            online
              ? { data: { user_id: 'user-1', consent_cloud_backup: true, consent_social: true }, error: null }
              : { data: null, error: { message: 'TypeError: Failed to fetch' } },
        }),
      }),
    } as never;
    const api = accountApi(sb);
    expect(await api.consent()).toEqual({ cloudBackup: true, social: true }); // read once online
    online = false;
    expect(await api.currentUser()).toEqual({ id: 'user-1', email: 'a@example.com' });
    expect(await api.consent()).toEqual({ cloudBackup: true, social: true });
  });

  it('a signed-out device stays signed out offline (no stored session)', async () => {
    const sb = {
      auth: { storage: { getItem: () => null }, storageKey: 'session', getSession: async () => ({ data: { session: null }, error: null }) },
    } as never;
    expect(await accountApi(sb).currentUser()).toBeNull();
  });
});
