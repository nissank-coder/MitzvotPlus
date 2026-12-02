import React, { useState } from 'react';
import { DEFAULT_REMINDER_TIME } from '../lib/reminders';
import { askReminderPermission, remindersAvailable } from '../native/reminders';
import { useAppStore } from '../store/AppStore';
import { Button, Surface } from './ds';

/**
 * Turning the daily reminder on and off (review 02.12.2026, §D). The phone's permission is asked
 * here, when the user chose to turn it on – never at start-up. A refusal changes nothing else in
 * the app; the user is told where to allow it later.
 */
export function useReminderControl() {
  const { state, updateSettings } = useAppStore();
  const prefs = state.settings.reminder;
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const enable = async (time = prefs?.time ?? DEFAULT_REMINDER_TIME) => {
    setBusy(true);
    try {
      const p = await askReminderPermission();
      const ok = p === 'granted';
      setRefused(!ok);
      updateSettings({ reminder: { enabled: ok, time, decidedAt: Date.now() } });
      return ok;
    } finally {
      setBusy(false);
    }
  };
  const disable = () => updateSettings({ reminder: { enabled: false, time: prefs?.time ?? DEFAULT_REMINDER_TIME, decidedAt: Date.now() } });
  const setTime = (time: string) => updateSettings({ reminder: { enabled: Boolean(prefs?.enabled), time, decidedAt: prefs?.decidedAt ?? Date.now() } });
  return { available: remindersAvailable(), prefs, enabled: Boolean(prefs?.enabled), refused, busy, enable, disable, setTime };
}

export const REFUSED_TEXT = 'הטלפון לא אישר התראות. אפשר לאשר בהגדרות הטלפון; כל השאר באפליקציה עובד כרגיל.';

/**
 * The offer, in context: on the home screen after something was recorded today, once – until the
 * user answered (yes or no). Never shown where reminders cannot be delivered (the web).
 */
export function ReminderOffer() {
  const { derived } = useAppStore();
  const c = useReminderControl();
  const [answered, setAnswered] = useState(false);
  if (!c.available || c.prefs?.decidedAt || derived.todayLogs.length === 0) {
    return answered && c.refused ? <p className="text-[13px] text-ink-muted" data-testid="reminder-refused">{REFUSED_TEXT}</p> : null;
  }
  return (
    <Surface as="section" aria-label="תזכורת יומית" className="p-4 flex flex-col gap-2.5 shadow-none border border-line" data-testid="reminder-offer">
      <span className="text-[15px] font-extrabold text-ink">תזכורת אחת ביום?</span>
      <span className="text-[13px] leading-5 text-ink-muted">
        תזכורת קצרה ב-{DEFAULT_REMINDER_TIME}, רק בימים שעוד לא נרשם בהם דבר. לא בשבת ובחג, בלי פרטים אישיים על מסך הנעילה. אפשר לשנות בפרופיל.
      </span>
      <span className="flex flex-row gap-2">
        <Button size="sm" disabled={c.busy} onClick={() => void c.enable().then(() => setAnswered(true))} data-testid="reminder-offer-yes">
          כן, ב-{DEFAULT_REMINDER_TIME}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            c.disable();
            setAnswered(true);
          }}
          data-testid="reminder-offer-no"
        >
          לא, תודה
        </Button>
      </span>
    </Surface>
  );
}
