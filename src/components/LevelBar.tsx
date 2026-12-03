import React from 'react';
import type { LevelInfo } from '../lib/progress';
import { AppIcon } from './AppIcon';
import { Meter, Num } from './ds';
import { ds } from '../theme';

/**
 * "רמת התמדה" (review of 02.12.2026, §4): one term, one calculation – derived.level / levelInfo() –
 * for the home screen and the progress screen. The bar is the way inside the CURRENT level (points
 * since its start out of the level's size), never the total divided by the next threshold. The level
 * measures activity in the app. Since the redesign (02.12.2026) each level has a name for the stage of
 * the routine ("בונים שגרה"), never a statement about the person, and there is no top level.
 */
export function levelSentence(l: LevelInfo): string {
  return `עוד ${l.toNext.toLocaleString('he-IL')} נקודות לרמה הבאה`;
}

export function LevelBar({ level, onOpen, detailed = false, onBrand = false, prominent = false }: { level: LevelInfo; onOpen?: () => void; detailed?: boolean; onBrand?: boolean; prominent?: boolean }) {
  const text = onBrand ? 'text-white' : 'text-ink';
  const muted = onBrand ? 'text-on-brand-muted' : 'text-ink-muted';
  const body = (
    <span className={`flex flex-col ${prominent ? 'gap-2' : 'gap-1.5'} w-full text-right`}>
      <span className="flex flex-row items-center gap-2">
        <AppIcon name="star" size={prominent ? 20 : 15} color={onBrand ? ds.lime : ds.brand} strokeWidth={2.4} />
        <span className={`${prominent ? 'text-[19px]' : 'text-[14px]'} font-extrabold ${text}`} data-testid="level-title">
          רמת התמדה <Num>{level.level}</Num>
        </span>
        <span className={`${prominent ? 'text-[15px]' : 'text-[13px]'} font-bold ${onBrand ? 'text-gold' : 'text-gold-ink'}`} data-testid="level-name">
          {level.name}
        </span>
        {detailed ? (
          <span className={`mr-auto text-[12px] ${muted}`}>
            סך הכול <Num>{level.total.toLocaleString('he-IL')}</Num> נקודות
          </span>
        ) : null}
      </span>
      <Meter value={level.isMax ? 1 : level.inLevel} max={level.isMax ? 1 : level.span} onBrand={onBrand} thin={!detailed && !prominent} thick={prominent} label={level.isMax ? `רמת התמדה ${level.level}, הרמה הגבוהה` : `רמת התמדה ${level.level}: ${level.inLevel} מתוך ${level.span} נקודות בדרך לרמה ${level.level + 1}`} />
      {detailed && !level.isMax ? (
        <span className={`text-[12px] ${muted}`}>
          <Num>{level.inLevel.toLocaleString('he-IL')}</Num> מתוך <Num>{level.span.toLocaleString('he-IL')}</Num> נקודות בדרך לרמה <Num>{level.level + 1}</Num>
        </span>
      ) : null}
      <span className={`${prominent ? 'text-[14px]' : 'text-[12px]'} font-bold ${onBrand ? 'text-lime' : 'text-lime-ink'}`} data-testid="level-next">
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
