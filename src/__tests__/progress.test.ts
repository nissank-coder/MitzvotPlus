import { describe, expect, it } from 'vitest';
import { addDays, hebrewNumeral, weekKeys, weekStartKey } from '../lib/dates';
import { bestStreak, currentStreak, levelInfo, weekBreakdown } from '../lib/progress';
import { ActivityLog } from '../types';

// 2026-11-23 is a Monday; 2026-11-21 is Shabbat.
const MON = '2026-11-23';

describe('dates', () => {
  it('starts the week on Sunday', () => {
    expect(weekStartKey(MON)).toBe('2026-11-22');
    expect(weekKeys(MON)).toHaveLength(7);
    expect(weekKeys(MON)[6]).toBe('2026-11-28');
  });

  it('adds days across month boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('writes Hebrew numerals', () => {
    expect(hebrewNumeral(787)).toBe('תשפ״ז');
    expect(hebrewNumeral(785)).toBe('תשפ״ה');
    expect(hebrewNumeral(15)).toBe('ט״ו');
    expect(hebrewNumeral(5)).toBe('ה׳');
  });
});

describe('streaks', () => {
  it('counts consecutive days ending today', () => {
    expect(currentStreak(new Set(['2026-11-23', '2026-11-22']), MON)).toBe(2);
  });

  it('does not break before the day is over', () => {
    expect(currentStreak(new Set(['2026-11-22']), MON)).toBe(1);
  });

  it('breaks after a missed weekday', () => {
    expect(currentStreak(new Set(['2026-11-23', '2026-11-19']), MON)).toBe(1);
  });

  it('does not break on Shabbat', () => {
    // Fri 20, (Shabbat 21 empty), Sun 22, Mon 23
    expect(currentStreak(new Set(['2026-11-20', '2026-11-22', '2026-11-23']), MON)).toBe(3);
    expect(bestStreak(new Set(['2026-11-20', '2026-11-22', '2026-11-23']))).toBe(3);
  });

  it('finds the best streak in history', () => {
    expect(bestStreak(new Set(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-10']))).toBe(3);
    expect(bestStreak(new Set())).toBe(0);
  });
});

describe('levels', () => {
  it('computes level and distance to next', () => {
    expect(levelInfo(0)).toMatchObject({ level: 1, toNext: 500 });
    expect(levelInfo(500)).toMatchObject({ level: 2, toNext: 1000, progress: 0 });
    expect(levelInfo(1000).progress).toBeCloseTo(0.5);
    expect(levelInfo(75_000)).toMatchObject({ level: 10, name: 'נר תמיד', toNext: 25_000, isMax: false });
    // There is always a next level, and each one after 10 needs 5,000 more points than the last.
    expect(levelInfo(100_000)).toMatchObject({ level: 11, inLevel: 0, span: 30_000 });
    expect(levelInfo(130_000)).toMatchObject({ level: 12, span: 35_000 });
    expect(levelInfo(112_500)).toMatchObject({ level: 11, inLevel: 12_500, span: 30_000 });
    let prevSpan = 0;
    for (let p = 75_000, last = 10; p < 5_000_000; p += 1_000) {
      const l = levelInfo(p);
      expect(l.level).toBeGreaterThanOrEqual(last); // never goes down
      if (l.level > last) {
        expect(l.span).toBeGreaterThan(prevSpan); // every level longer than the one before
        prevSpan = l.span;
        last = l.level;
      }
      expect(l.toNext).toBeGreaterThan(0);
    }
  });
});

describe('week breakdown', () => {
  const log = (dateKey: string, points = 10): ActivityLog => ({
    id: Math.random().toString(),
    title: 't',
    icon: 'heart',
    points,
    createdAt: 0,
    dateKey,
    kind: 'mitzvah',
  });

  it('only counts the current week, distinct actions per day', () => {
    const logs = [log('2026-11-21'), log('2026-11-22'), log(MON), { ...log(MON, 5), title: 'other' }, log(MON)];
    const points = new Map([['2026-11-21', 10], ['2026-11-22', 10], [MON, 15]]);
    const result = weekBreakdown(logs, MON, points);
    expect(result.total).toBe(3); // Sunday 1 + Monday 2 distinct (the repeat of 't' is not a new action)
    expect(result.points).toBe(25);
    expect(result.days[1]).toMatchObject({ count: 2, isToday: true });
    expect(result.days[2]?.isFuture).toBe(true);
  });
});
