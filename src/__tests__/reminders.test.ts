import { describe, expect, it } from 'vitest';
import { cityById } from '../data/locations';
import { getRestWindow } from '../lib/jewishCalendar';
import { REMINDER_TEXT, REMINDER_TIMES, inQuietHours, planReminders, zonedInstant } from '../lib/reminders';

/** Review 02.12.2026, §D – the daily reminder plan. */
const city = cityById('jerusalem');
const base = (over: Partial<Parameters<typeof planReminders>[0]> = {}) =>
  planReminders({
    prefs: { enabled: true, time: '20:00', decidedAt: 1 },
    permitted: true,
    now: new Date('2026-12-02T08:00:00Z'), // Wednesday, 10:00 in Jerusalem
    todayKey: '2026-12-02',
    tzid: city.tzid,
    recordedToday: false,
    isRestAt: (at) => getRestWindow(at, city).active,
    ...over,
  });

describe('daily reminder plan', () => {
  it('nothing without the user turning it on, or without the phone permission; legacy settings do not count', () => {
    expect(base({ prefs: undefined })).toEqual([]);
    expect(base({ prefs: { enabled: false, time: '20:00' } })).toEqual([]);
    expect(base({ permitted: false })).toEqual([]);
  });
  it('one a day at the chosen time in the city zone; none on Friday night; Saturday night after tzeit is fine', () => {
    const plan = base();
    expect(plan.map((r) => r.dateKey)).toEqual(['2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
    expect(plan[0]!.at.toISOString()).toBe('2026-12-02T18:00:00.000Z');
    expect(new Set(plan.map((r) => r.dateKey)).size).toBe(plan.length);
  });
  it('a morning reminder: on Friday yes (before candle lighting), on Shabbat morning no', () => {
    const morning = base({ prefs: { enabled: true, time: '09:00' } }).map((r) => r.dateKey);
    expect(morning).toContain('2026-12-04');
    expect(morning).not.toContain('2026-12-05');
  });
  it('a day with an entry is skipped; undoing it brings the reminder back', () => {
    expect(base({ recordedToday: true })[0]!.dateKey).toBe('2026-12-03');
    expect(base({ recordedToday: false })[0]!.dateKey).toBe('2026-12-02');
  });
  it('a time that already passed today is not scheduled for today', () => {
    expect(base({ now: new Date('2026-12-02T18:30:00Z') })[0]!.dateKey).toBe('2026-12-03');
  });
  it('quiet hours: 22:00–07:00 is never offered nor planned', () => {
    expect(inQuietHours('22:00')).toBe(true);
    expect(inQuietHours('06:30')).toBe(true);
    expect(inQuietHours('07:00')).toBe(false);
    expect(REMINDER_TIMES[0]).toBe('07:00');
    expect(REMINDER_TIMES.at(-1)).toBe('21:30');
    expect(base({ prefs: { enabled: true, time: '23:00' } })).toEqual([]);
  });
  it('the city zone, not the phone zone, and across a clock change', () => {
    expect(zonedInstant('2026-12-02', '20:00', 'America/New_York').toISOString()).toBe('2026-12-03T01:00:00.000Z');
    expect(zonedInstant('2026-03-29', '20:00', 'Europe/London').toISOString()).toBe('2026-03-29T19:00:00.000Z');
  });
  it('the text on the lock screen says nothing private', () => {
    expect(`${REMINDER_TEXT.title} ${REMINDER_TEXT.body}`).not.toMatch(/תפילין|ברכ|תפיל|לימוד|\d/);
  });
});

import { reminderText as styleText } from '../lib/reminders';
describe('reminder wording (design v2.1)', () => {
  it('warm uses the gender the user chose, never a guess; every style stays generic', () => {
    expect(styleText('warm', 'male').body).toMatch(/^צדיק,/);
    expect(styleText('warm', 'female').body).toMatch(/^צדקת,/);
    expect(styleText('warm', undefined).body).toMatch(/^צדיק\/ה,/);
    expect(styleText(undefined, 'male').body).toBe('תזכורת יומית: זמן טוב לצעד הבא שלך');
    for (const s of ['plain', 'warm', 'short'] as const)
      for (const g of ['male', 'female'] as const) {
        const t = styleText(s, g);
        expect(t.title).toBe('מצוות פלוס');
        expect(t.body).not.toMatch(/\d|תפיל|ברכ|תהילים|צדקה |לשון|לימוד/);
      }
  });
});
