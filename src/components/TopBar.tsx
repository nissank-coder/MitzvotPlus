import React from 'react';
import { ILL } from '../lib/illustrations';
import { useAppStore } from '../store/AppStore';
import { AvatarButton } from './Avatar';

/**
 * The top of every main screen in the redesign: the name "מצוות פלוס", the points (a tap opens the
 * progress) and the user's figure – the way into the personal area and its settings.
 */
export function TopBar({ onOpenProfile, onOpenProgress, title }: { onOpenProfile: () => void; onOpenProgress?: () => void; title?: string }) {
  const { state, derived } = useAppStore();
  const points = derived.totalPoints.toLocaleString('he-IL');
  return (
    <header dir="rtl" className="flex flex-row items-center gap-2 pt-1 pb-2">
      <div className="flex-1 min-w-0 flex flex-row items-center gap-2">
        <img src={ILL.logo} alt="" className="w-[34px] h-[34px] shrink-0" />
        {title ? (
          <h1 className="text-[20px] font-bold text-ink truncate">{title}</h1>
        ) : (
          <span className="text-[20px] font-bold text-brand whitespace-nowrap">
            מצוות <span className="text-gold-ink">פלוס</span>
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onOpenProgress}
        disabled={!onOpenProgress}
        aria-label={`${points} נקודות. להתקדמות שלי`}
        className="shrink-0 min-h-[44px] flex flex-row items-center gap-1.5 pr-2.5 pl-3.5 rounded-full border-[1.5px] border-line bg-surface text-ink text-[17px] font-bold ds-shadow"
        data-testid="points-pill"
      >
        <img src={ILL.star} alt="" className="w-6 h-6" />
        <span dir="ltr">{points}</span>
      </button>
      <AvatarButton gender={state.profile.gender} name={state.userName} onPress={onOpenProfile} />
    </header>
  );
}
