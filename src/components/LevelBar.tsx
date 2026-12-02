import React from 'react';
import type { LevelInfo } from '../lib/progress';
import { AppIcon } from './AppIcon';
import { Meter, Num } from './ds';
import { ds } from '../theme';

/**
 * "רמת התמדה" (review of 02.12.2026, §4): one term, one calculation – derived.level / levelInfo() –
 * for the home screen and the progress screen. The bar is the way inside the CURRENT level (points
 * since its start out of the level's size), never the total divided by the next threshold. The level
 * measures activity in the app; the old level names ("נאמן", "עובד ה׳") are not shown, as they read
 * as a statement about a person. At the top level there is no "0 more points": the level is done and
 * a next goal is offered instead.
 */
export function levelSentence(l: LevelInfo): string {
  return l.isMax ? 'השלמת את כל הרמות. אפשר להמשיך עם אתגר או יעד אישי' : `עוד ${l.toNext.toLocaleString('he-IL')} נקודות לרמה הבאה`;
}

export function LevelBar({ level, onOpen, detailed = false, onBrand = false }: { level: LevelInfo; onOpen?: () => void; detailed?: boolean; onBrand?: boolean }) {
  const text = onBrand ? 'text-white' : 'text-ink';
  const muted = onBrand ? 'text-on-brand-muted' : 'text-ink-muted';
  const body = (
    <span className="flex flex-col gap-1.5 w-full text-right">
      <span className="flex flex-row items-center gap-2">
        <AppIcon name="star" size={15} color={onBrand ? ds.lime : ds.brand} strokeWidth={2.4} />
        <span className={`text-[14px] font-extrabold ${text}`} data-testid="level-title">
          רמת התמדה <Num>{level.level}</Num>
        </span>
        {detailed ? (
          <span className={`mr-auto text-[12px] ${muted}`}>
            סך הכול <Num>{level.total.toLocaleString('he-IL')}</Num> נקודות
          </span>
        ) : null}
      </span>
      <Meter value={level.isMax ? 1 : level.inLevel} max={level.isMax ? 1 : level.span} onBrand={onBrand} thin={!detailed} label={level.isMax ? `רמת התמדה ${level.level}, הרמה הגבוהה` : `רמת התמדה ${level.level}: ${level.inLevel} מתוך ${level.span} נקודות בדרך לרמה ${level.level + 1}`} />
      {detailed && !level.isMax ? (
        <span className={`text-[12px] ${muted}`}>
          <Num>{level.inLevel.toLocaleString('he-IL')}</Num> מתוך <Num>{level.span.toLocaleString('he-IL')}</Num> נקודות בדרך לרמה <Num>{level.level + 1}</Num>
        </span>
      ) : null}
      <span className={`text-[12px] font-bold ${onBrand ? 'text-lime' : 'text-lime-ink'}`} data-testid="level-next">
        {levelSentence(level)}
      </span>
    </span>
  );
  return onOpen ? (
    <button type="button" onClick={onOpen} className="w-full min-h-[44px]" aria-label={`רמת התמדה ${level.level}. ${levelSentence(level)}. להתקדמות`} data-testid="home-level">
      {body}
    </button>
  ) : (
    <div data-testid="progress-level">{body}</div>
  );
}
