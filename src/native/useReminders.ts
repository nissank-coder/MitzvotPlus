import { useEffect, useRef, useState } from 'react';
import { getRestWindow } from '../lib/jewishCalendar';
import { planReminders, reminderText } from '../lib/reminders';
import { useAppStore } from '../store/AppStore';
import { applyReminders, cancelReminders, onReminderTap, reminderPermission, remindersAvailable } from './reminders';

/**
 * Keeps the phone's reminders in step with the app: re-planned when an entry is saved or undone,
 * when habits, the reminder setting, the city or the day change, when entries of the account arrive
 * from another device, and when the app comes back to the front (a changed time zone or clock).
 * Switching account or deleting the data cancels everything first.
 */
export function useReminders(openToday: () => void) {
  const { hydrated, state, derived, calendar, space } = useAppStore();
  const prefs = state.settings.reminder;
  const recordedToday = state.logs.some((l) => l.dateKey === derived.todayKey);
  const city = calendar.city;
  const run = useRef(0);
  // Back to the front: the clock or the phone's settings may have changed meanwhile.
  const [wake, setWake] = useState(0);
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && setWake((w) => w + 1);
    document.addEventListener('visibilitychange', again);
    document.addEventListener('resume', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      document.removeEventListener('resume', again);
    };
  }, []);

  useEffect(() => {
    if (!hydrated || !remindersAvailable()) return;
    const n = (run.current += 1);
    void (async () => {
      const permitted = (await reminderPermission()) === 'granted';
      const plan = planReminders({
        prefs: state.onboarded ? prefs : undefined,
        permitted,
        now: new Date(),
        todayKey: derived.todayKey,
        tzid: city.tzid,
        recordedToday,
        isRestAt: (at) => getRestWindow(at, city).active,
      });
      if (n !== run.current) return; // a newer plan is on its way
      await applyReminders(plan, reminderText(state.settings.reminderStyle, state.profile.gender)).catch(() => undefined);
    })();
  }, [hydrated, space, state.onboarded, prefs?.enabled, prefs?.time, derived.todayKey, recordedToday, city, state.goalHistory, wake, state.settings.reminderStyle, state.profile.gender]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another account (or none) is on screen: nothing of the previous one may stay scheduled.
  useEffect(() => () => void cancelReminders(), [space]);

  useEffect(() => {
    let off = () => undefined as void;
    void onReminderTap(openToday).then((f) => (off = f));
    return () => off();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
