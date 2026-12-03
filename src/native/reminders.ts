import { Capacitor } from '@capacitor/core';
import type { PlannedReminder } from '../lib/reminders';
import { REMINDER_TEXT } from '../lib/reminders';

/**
 * The phone side of the daily reminder (see src/lib/reminders.ts for the rules). On the web there is
 * no delivery, so the setting says so instead of pretending. The plugin is loaded only when used.
 */
export const remindersAvailable = () => Capacitor.isNativePlatform();

const plugin = async () => (await import('@capacitor/local-notifications')).LocalNotifications;

export type ReminderPermission = 'granted' | 'denied' | 'prompt' | 'unavailable';

export async function reminderPermission(): Promise<ReminderPermission> {
  if (!remindersAvailable()) return 'unavailable';
  try {
    const p = (await (await plugin()).checkPermissions()).display;
    return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'unavailable';
  }
}

/** Asked only when the user turns reminders on (in context, never at start-up). */
export async function askReminderPermission(): Promise<ReminderPermission> {
  if (!remindersAvailable()) return 'unavailable';
  try {
    const p = (await (await plugin()).requestPermissions()).display;
    return p === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Removes every reminder of this app that is still waiting on the phone. */
export async function cancelReminders(): Promise<void> {
  if (!remindersAvailable()) return;
  try {
    const ln = await plugin();
    const { notifications } = await ln.getPending();
    if (notifications.length) await ln.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
  } catch {
    /* nothing scheduled or the plugin is missing: nothing to cancel */
  }
}

/** Replaces what is waiting on the phone with `plan` (an empty plan just cancels). */
export async function applyReminders(plan: PlannedReminder[], text: { title: string; body: string } = REMINDER_TEXT): Promise<void> {
  if (!remindersAvailable()) return;
  await cancelReminders();
  if (!plan.length) return;
  const ln = await plugin();
  await ln.schedule({
    notifications: plan.map((r) => ({
      id: r.id,
      title: text.title,
      body: text.body,
      schedule: { at: r.at, allowWhileIdle: false },
      isExactNotification: false,
      // iOS / Android lock screens: a generic text only; nothing about what the user does.
      extra: { kind: 'daily-reminder', open: 'today' },
    })),
  });
}

/** A tap on a reminder opens the app at `today`; it never records anything. */
export async function onReminderTap(open: () => void): Promise<() => void> {
  if (!remindersAvailable()) return () => undefined;
  try {
    const handle = await (await plugin()).addListener('localNotificationActionPerformed', (e) => {
      if (e.notification.extra?.kind === 'daily-reminder') open();
    });
    return () => void handle.remove();
  } catch {
    return () => undefined;
  }
}
