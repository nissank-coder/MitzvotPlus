import React, { useState } from 'react';
import { Segmented } from '../components/Segmented';
import { ILL } from '../lib/illustrations';

/**
 * "חברים" (redesign 02.12.2026): the צדיקים table – friendly competition among friends who chose to
 * take part – next to "לומדים יחד" (the pair challenge and יישר כוח). Both need an account and a
 * server, so they exist only in builds with the social layer; elsewhere the tab says so honestly.
 */
export function FriendsScreen({ top, together, leaderboard }: { top: React.ReactNode; together: React.ReactNode | null; leaderboard?: React.ReactNode | null }) {
  const [view, setView] = useState<'board' | 'together'>(leaderboard ? 'board' : 'together');
  if (!together) {
    return (
      <div dir="rtl" className="flex-1 bg-canvas px-4 pb-28 pt-2 flex flex-col gap-4">
        {top}
        <section className="rounded-[26px] bg-surface p-5 flex flex-col items-center text-center gap-3 ds-shadow" data-testid="friends-unavailable">
          <img src={ILL.trophy} alt="" className="w-20 h-20" />
          <h1 className="text-[21px] font-bold text-ink">חברים, צדיקים וצדיקות</h1>
          <p className="text-[15px] leading-6 text-ink-muted">
            מתחרים בחברותא, מזמינים חבר לאתגר לימוד ושולחים יישר כוח. החלק הזה דורש חשבון ועדיין לא פתוח בגרסה הזו. כל מה שרשמת נשאר במכשיר שלך.
          </p>
        </section>
      </div>
    );
  }
  return (
    <div dir="rtl" className="flex-1 bg-canvas flex flex-col">
      <div className="px-4 pt-2 flex flex-col gap-2">
        {top}
        {leaderboard ? (
          <Segmented
            label="חברים"
            value={view}
            options={[
              { value: 'board', label: 'צדיקים וצדיקות' },
              { value: 'together', label: 'חברים ואתגרים' },
            ]}
            onChange={(v) => setView(v as 'board' | 'together')}
          />
        ) : null}
      </div>
      {view === 'board' && leaderboard ? leaderboard : together}
    </div>
  );
}
