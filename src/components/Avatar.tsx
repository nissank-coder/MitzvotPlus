import React from 'react';
import type { Gender } from '../types';

/**
 * The personal-area entrance (owner's decision 02.12.2026): a figure by the profile's gender – a man
 * with a kippah or a woman – in the top corner of the main screens. Drawn, not a photo: nothing about
 * the user leaves the device for it.
 */
export function AvatarFigure({ gender, size = 44 }: { gender?: Gender; size?: number }) {
  const female = gender === 'female';
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="24" fill="#E4ECF8" />
      <clipPath id={female ? 'av-f' : 'av-m'}>
        <circle cx="24" cy="24" r="24" />
      </clipPath>
      <g clipPath={`url(#${female ? 'av-f' : 'av-m'})`}>
        <path d="M8 50c0-10 7-16 16-16s16 6 16 16z" fill={female ? '#1F9D6B' : '#1E4F96'} />
        {female ? <path d="M12 26c0-10 5-15 12-15s12 5 12 15c0 5-1 9-2 11H14c-1-2-2-6-2-11z" fill="#7A4A2A" /> : null}
        <rect x="20.5" y="28" width="7" height="7" rx="3" fill="#E9B48A" />
        <circle cx="24" cy="21" r="9" fill="#F2C29B" />
        {female ? (
          <path d="M15 20c1-6 5-9 9-9s8 3 9 9c-4-1-8-3-10-6-2 3-5 5-8 6z" fill="#7A4A2A" />
        ) : (
          <>
            <path d="M15.5 17c1-5 4.5-7.5 8.5-7.5s7.5 2.5 8.5 7.5c-2-1.2-5-2-8.5-2s-6.5.8-8.5 2z" fill="#4A3426" />
            <path d="M18 12.5a6 3 0 0 1 12 0z" fill="#16213A" />
          </>
        )}
        <circle cx="20.8" cy="21.5" r="1.1" fill="#16213A" />
        <circle cx="27.2" cy="21.5" r="1.1" fill="#16213A" />
        <path d="M21.2 25.2c1.6 1.4 4 1.4 5.6 0" fill="none" stroke="#16213A" strokeWidth="1.3" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function AvatarButton({ gender, name, onPress, size = 44 }: { gender?: Gender; name: string; onPress: () => void; size?: number }) {
  return (
    <button type="button" onClick={onPress} aria-label={`האזור האישי של ${name} – פרופיל והגדרות`} className="shrink-0 min-w-[44px] min-h-[44px] rounded-full border-2 border-surface ds-shadow flex items-center justify-center" data-testid="avatar">
      <AvatarFigure gender={gender} size={size} />
    </button>
  );
}
