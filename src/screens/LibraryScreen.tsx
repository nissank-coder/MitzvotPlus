import React from 'react';
import { TopBar } from '../components/TopBar';
import { DVAR_TORAH_AVAILABLE } from '../content/registry';
import { mitzvahOfDay } from '../data/mitzvot';
import { ILL } from '../lib/illustrations';
import { useAppStore } from '../store/AppStore';
import { FeatureKey } from '../types';

type Tile = { key: Exclude<FeatureKey, null>; title: string; note: string; img: string };

/**
 * "סידור ולימוד" (redesign 02.12.2026): everything to read and learn, each with its picture. Opening a
 * text records nothing; recording is the user's own act (the + or "רשמתי").
 */
export function LibraryScreen({ onOpenFeature, onOpenProfile, onOpenProgress }: { onOpenFeature: (f: Exclude<FeatureKey, null>) => void; onOpenProfile: () => void; onOpenProgress: () => void }) {
  const { derived, state } = useAppStore();
  const groups: Array<{ title: string; tiles: Tile[] }> = [
    {
      title: 'תפילה',
      tiles: [
        { key: 'siddur', title: 'סידור', note: 'נוסח ספרד, גם בלי אינטרנט', img: ILL.siddur },
        { key: 'prayers', title: 'זמני תפילה', note: 'לפי העיר שבחרת', img: ILL.sunrise },
        { key: 'tehillim', title: 'תהילים', note: 'כל 150 הפרקים', img: ILL.tehillim },
      ],
    },
    {
      title: 'לימוד',
      tiles: [
        { key: 'learning', title: 'הלימוד שלי', note: 'הלכה יומית, דף יומי ועוד', img: ILL.book },
        ...(DVAR_TORAH_AVAILABLE ? [{ key: 'torah' as const, title: 'דבר תורה', note: 'מחשבה קצרה ליום', img: ILL.torahScroll }] : []),
        { key: 'mitzvot', title: 'ספריית מצוות', note: `היום: ${mitzvahOfDay(derived.todayKey).title}`, img: ILL.books },
      ],
    },
    {
      title: 'ברכות ומידות',
      tiles: [
        { key: 'blessings', title: '100 ברכות', note: `${derived.blessingTotal} מתוך ${state.blessingGoal} היום`, img: ILL.bread },
        { key: 'blessingGuide', title: 'איזו ברכה?', note: 'ברכות הנהנין, הריח והראייה', img: ILL.star },
        { key: 'speech', title: 'שמירת הלשון', note: 'טיימר פרטי במכשיר', img: ILL.speech },
      ],
    },
  ];
  return (
    <div dir="rtl" className="flex-1 bg-canvas px-4 pb-28 pt-2 flex flex-col gap-4">
      <TopBar onOpenProfile={onOpenProfile} onOpenProgress={onOpenProgress} title="סידור ולימוד" />
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="flex flex-col gap-2.5">
          <h2 className="text-[17px] font-bold text-ink">{g.title}</h2>
          <div className="grid grid-cols-3 gap-2.5">
            {g.tiles.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => onOpenFeature(t.key)}
                className="min-h-[136px] rounded-[22px] bg-surface p-3 flex flex-col items-center text-center gap-1.5 ds-shadow active:scale-[0.98] transition-transform"
                data-testid={`library-${t.key}`}
              >
                <img src={t.img} alt="" className="w-14 h-14" />
                <span className="text-[15px] font-bold text-ink leading-tight">{t.title}</span>
                <span className="text-[12px] text-ink-muted leading-4">{t.note}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
