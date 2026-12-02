import React from 'react';
import { ds } from '../theme';
import { IconName, TabKey } from '../types';
import { AppIcon } from './AppIcon';

/**
 * Bottom navigation of the redesign (owner's decision 02.12.2026): five places – היום, סידור ולימוד,
 * לוח שנה, ההתקדמות שלי, חברים (RTL: the first is on the right). The personal area is the figure in
 * the top corner; recording is the floating + (QuickAddFab). "אתגרים" lives inside the progress.
 */
const items: Array<{ key: TabKey; label: string; icon: IconName }> = [
  { key: 'today', label: 'היום', icon: 'home' },
  { key: 'library', label: 'סידור ולימוד', icon: 'book' },
  { key: 'calendar', label: 'לוח שנה', icon: 'calendar' },
  { key: 'progress', label: 'ההתקדמות שלי', icon: 'chart' },
  { key: 'friends', label: 'חברים', icon: 'community' },
];

/** The tab a screen belongs to, for the highlight ("אתגרים" is part of the progress). */
export const navTabOf = (tab: TabKey): TabKey => (tab === 'tracks' ? 'progress' : tab === 'community' ? 'friends' : tab);

export function BottomNav({ active, onSelect }: { active: TabKey; onSelect: (tab: TabKey) => void }) {
  const current = navTabOf(active);
  return (
    <nav dir="rtl" aria-label="ניווט ראשי" className="sticky bottom-0 z-30 flex flex-row items-stretch bg-surface border-t border-line px-0.5 pt-1.5 safe-bottom shadow-[0_-4px_16px_rgba(22,33,58,0.05)]">
      {items.map((item) => {
        const on = item.key === current;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onSelect(item.key)}
            aria-current={on ? 'page' : undefined}
            aria-label={item.label}
            data-testid={`tab-${item.key}`}
            className="flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 min-h-[56px]"
          >
            <span className={`w-[52px] h-[30px] rounded-full flex items-center justify-center ${on ? 'bg-brand-soft' : ''}`}>
              <AppIcon name={item.icon} size={22} color={on ? ds.brand : ds.inkMuted} strokeWidth={on ? 2.2 : 1.8} />
            </span>
            <span className={`text-[11px] leading-tight text-center ${on ? 'font-bold text-brand' : 'font-medium text-ink-muted'}`}>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** The floating "+" (quick recording), above the bar on the left – as in the design. */
export function QuickAddFab({ onAdd }: { onAdd: () => void }) {
  return (
    <div dir="ltr" className="sticky z-40 h-0 flex flex-row justify-start px-4" style={{ bottom: 'calc(80px + var(--sab))' }}>
      <button
        type="button"
        onClick={onAdd}
        aria-label="תיעוד מהיר – הוספת פעולה"
        className="-mt-[64px] w-16 h-16 rounded-[20px] bg-brand active:bg-brand-press flex items-center justify-center shadow-[0_8px_20px_rgba(30,79,150,0.35)]"
        data-testid="quick-add-fab"
      >
        <AppIcon name="plus" size={32} color={ds.white} strokeWidth={2.4} />
      </button>
    </div>
  );
}
