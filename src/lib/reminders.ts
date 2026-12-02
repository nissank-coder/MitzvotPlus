/**
 * Local reminders (review of 02.12.2026, §D): one gentle reminder a day at the most, only after the
 * user turned it on themself. This file is the plan – pure and testable; src/native/reminders.ts
 * hands it to the phone.
 *
 * Rules:
 * - Separate consent. The old `settings.notifications` (default true, never asked) is NOT consent;
 *   only `settings.reminder.enabled`, set by the user, is.
 * - At most one a day, at the time the user chose, in the city's time zone (the same day boundary
 *   as everything else in the app). The time cannot be in the quiet hours (22:00–07:00).
 * - Not on Shabbat or Yom Tov: no reminder whose moment falls inside a rest window (from candle
 *   lighting until tzeit), the same rule that locks recording.
 * - Nothing on a day something was already recorded (by any device of the account): the plan for
 *   today is dropped the moment an entry is saved, and comes back if that entry is undone.
 * - A generic text: nothing private on the lock screen – no habit, no mitzvah, no counts, no name.
 * - Never an exact alarm (the phone may move it a little to save battery).
 * - A tap opens the home screen; it never records anything.
 * - Not deduplicated across devices: each phone with reminders on keeps its own plan.
 */
export type ReminderPrefs = { enabled: boolean; time: string; decidedAt?: number };

export const DEFAULT_REMINDER_TIME = '20:00';
export const QUIET_HOURS = { from: '22:00', to: '07:00' } as const;
export const REMINDER_TEXT = { title: 'מצוות פלוס', body: 'תזכורת יומית: זמן טוב לצעד הבא שלך' } as const;

/**
 * The wording the user chose (design v2.1): plain, warm – with "צדיק" / "צדקת" by the profile the
 * user filled in themself (never guessed) – or short. Every style is still generic: nothing about
 * what the user does, no counts, no name – it shows on the lock screen.
 */
export type ReminderStyle = 'plain' | 'warm' | 'short';
export const REMINDER_STYLES: Array<{ value: ReminderStyle; label: string }> = [
  { value: 'plain', label: 'רגיל' },
  { value: 'warm', label: 'חם' },
  { value: 'short', label: 'קצר' },
];
export function reminderText(style: ReminderStyle | undefined, gender: 'male' | 'female' | undefined): { title: string; body: string } {
  if (style === 'warm') {
    const who = gender === 'female' ? 'צדקת' : gender === 'male' ? 'צדיק' : 'צדיק/ה';
    return { title: REMINDER_TEXT.title, body: `${who}, הצעד הבא שלך מחכה לך היום` };
  }
  if (style === 'short') return { title: REMINDER_TEXT.title, body: 'הצעד הבא שלך מחכה' };
  return { ...REMINDER_TEXT };
}
/** How many days ahead are kept on the phone (re-planned on every opening of the app). */
export const PLAN_DAYS = 7;

const minutes = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

export function inQuietHours(time: string): boolean {
  const v = minutes(time);
  if (Number.isNaN(v)) return true;
  return v >= minutes(QUIET_HOURS.from) || v < minutes(QUIET_HOURS.to);
}

/** The times offered: every half hour outside the quiet hours. */
export const REMINDER_TIMES: string[] = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).filter((t) => !inQuietHours(t));

/** The instant of a wall-clock time on a date in an IANA time zone (not the device zone). */
export function zonedInstant(dateKey: string, time: string, tzid: string): Date {
  const [y, mo, d] = dateKey.split('-').map(Number) as [number, number, number];
  const m = minutes(time);
  const wall = Date.UTC(y, mo - 1, d, Math.floor(m / 60), m % 60);
  const offsetAt = (at: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tzid, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(at));
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - at;
  };
  let at = wall - offsetAt(wall);
  at = wall - offsetAt(at); // a second pass settles the days of a clock change
  return new Date(at);
}

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export type PlannedReminder = { id: number; dateKey: string; at: Date };

/**
 * The reminders to keep on the phone now. `recordedToday` – anything saved today (any device);
 * `isRestAt` – whether a moment is inside Shabbat / Yom Tov for the user's city.
 */
export function planReminders(input: {
  prefs: ReminderPrefs | undefined;
  permitted: boolean;
  now: Date;
  todayKey: string;
  tzid: string;
  recordedToday: boolean;
  isRestAt: (at: Date) => boolean;
  days?: number;
}): PlannedReminder[] {
  const { prefs, permitted, now, todayKey, tzid, recordedToday, isRestAt } = input;
  if (!prefs?.enabled || !permitted || inQuietHours(prefs.time)) return [];
  const out: PlannedReminder[] = [];
  for (let i = 0; i < (input.days ?? PLAN_DAYS); i += 1) {
    const dateKey = addDays(todayKey, i);
    if (i === 0 && recordedToday) continue;
    const at = zonedInstant(dateKey, prefs.time, tzid);
    if (at.getTime() <= now.getTime() + 60_000) continue;
    if (isRestAt(at)) continue;
    out.push({ id: Number(dateKey.replace(/-/g, '')), dateKey, at });
  }
  return out;
}
