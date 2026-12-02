import type { LevelInfo } from './progress';
import { topicOf } from './challenges';

/**
 * Encouragement by context (review of 02.12.2026, §6–7): one line, chosen by priority from the real
 * state, or nothing – never a random sentence and never a number that is not true. Product copy,
 * not quotations.
 */
export type EncourageInput = {
  activeChallenges: Array<{ def: { id: string; title: string; unit: string }; value: number; target: number; daysLeft: number }>;
  level: LevelInfo;
  todayGoalMet: boolean;
};

export function encouragement(x: EncourageInput): string | null {
  const close = x.activeChallenges.find((c) => c.daysLeft > 0 && c.target - c.value === 1);
  if (close) return `${close.def.title}: עוד אחד להשלמת האתגר`;
  if (!x.level.isMax && x.level.toNext > 0 && x.level.toNext <= 100) return `עוד ${x.level.toNext} נקודות לרמה הבאה. ההתקדמות כבר נראית`;
  return null;
}

/** Whether a habit moves an active challenge – such a habit is offered first as the next step. */
export function habitAdvances(habitDomain: string | undefined, habitId: string, challengeIds: readonly string[]): boolean {
  return challengeIds.some((id) => {
    const t = topicOf({ id });
    return (t === 'learning' && habitDomain === 'learning' && habitId !== 'tehillim') || (t === 'blessings' && habitDomain === 'blessings') || (t === 'tehillim' && habitId === 'tehillim') || t === 'habits';
  });
}
