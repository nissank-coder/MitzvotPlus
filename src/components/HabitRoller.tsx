import React, { useEffect, useRef, useState } from 'react';
import { habitIllustration, PRAYER_ILLUSTRATION } from '../lib/illustrations';
import { ROLLER, rollerIcon } from '../lib/rollerIcons';
import type { ActionKey } from '../types';
import { AppIcon } from './AppIcon';
import { ds } from '../theme';

/**
 * The domain roller (owner's design v2.1, 02.12.2026): the habits the user chose, and – when they are
 * on – 100 ברכות, the private שמירת הלשון counter and a seasonal domain (חנוכה), as round pictures on
 * a wheel. The one in the middle is large with a ring of today's progress; the nearest neighbours carry
 * a short label. Swipe (over 36px) or tap to turn it; it never turns by itself, and turning records
 * nothing. The card under it belongs to the domain in the middle and records through the app's one
 * recording flow (a prayer still asks "in a minyan or not"; undo stays in the message that follows).
 * "כל התחומים" is a full alternative to the wheel, as a grid.
 */
export type RollerKind = 'habit' | 'brachot' | 'lashon' | 'chanukah';
export type RollerHabit = {
  id: string;
  title: string;
  /** Short name under a neighbour. */
  short?: string;
  value: number;
  needed: number;
  done: boolean;
  kind?: RollerKind;
  /** A private domain: blue ring, no badge, never compared or shared. */
  private?: boolean;
  /** A line under the title on the card. */
  note?: string;
};

type Props = {
  habits: RollerHabit[];
  /** The domain to start on (the recommended next step). */
  startId?: string;
  /** Turn to this domain (from "כל התחומים"); changes when the user picks one. */
  selectId?: { id: string; at: number } | null;
  /** Prayers already recorded today (for the three-prayers card). */
  prayersToday: Set<string>;
  locked?: boolean;
  actionText: (id: string, needed: number) => string;
  onRecordHabit: (id: string) => void;
  onRecordAction: (key: ActionKey) => void;
  /** "כמה יחד": n blessings at once. */
  onRecordBlessings: (n: number) => void;
  onOpenBlessings: () => void;
  onOpenSpeech: () => void;
  /** The private counter, already formatted ("3 ימים ו־4 שעות"), or null before it started. */
  speechText: string | null;
};

// Sizes by distance from the middle (owner's request, 03.12.2026, after the "כללית מושלם" roller):
// the one in focus is large; each step away is smaller.
const SIZE = [156, 76, 56, 42];
const DIST = [0, 120, 186, 236];
const CENTER_Y = 84;
const TOP = SIZE.map((s) => CENTER_Y - s / 2);
/** The open ring: 300° of the circle, the gap at the bottom. */
const ARC_DEG = 300;
const PRAYERS: Array<{ key: ActionKey; name: string }> = [
  { key: 'shacharit', name: 'שחרית' },
  { key: 'mincha', name: 'מנחה' },
  { key: 'arvit', name: 'ערבית' },
];

export function rollerPicture(h: RollerHabit): string {
  if (h.kind === 'brachot') return ROLLER.brachot;
  if (h.kind === 'lashon') return ROLLER.lashon;
  if (h.kind === 'chanukah') return ROLLER.hanukkiah;
  return rollerIcon(h.id) ?? habitIllustration(h.id);
}

/** The open ring of progress: a grey track of 300° and the green part done, from the gap's left end. */
function OpenRing({ frac, stroke, color }: { frac: number; stroke: number; color: string }) {
  const r = 50 - stroke / 2 - 1;
  const C = 2 * Math.PI * r;
  const arc = (C * ARC_DEG) / 360;
  // Start at the left end of the gap (gap centred at the bottom), drawing clockwise.
  const rotate = 90 + (360 - ARC_DEG) / 2;
  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full" aria-hidden="true" style={{ transform: `rotate(${rotate}deg)` }}>
      <circle cx="50" cy="50" r={r} fill="none" stroke={ds.track} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${arc.toFixed(1)} ${C.toFixed(1)}`} />
      {frac > 0 ? <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(frac * arc).toFixed(1)} ${C.toFixed(1)}`} /> : null}
    </svg>
  );
}

export function HabitRoller(props: Props) {
  const { habits, startId, selectId, prayersToday, locked, actionText, onRecordHabit, onRecordAction, onRecordBlessings, onOpenBlessings, onOpenSpeech, speechText } = props;
  const n = habits.length;
  const startIndex = Math.max(0, habits.findIndex((h) => h.id === startId));
  const [sel, setSel] = useState(startIndex);
  const [many, setMany] = useState<number | null>(null);
  // It starts on the recommended step and then never turns by itself (design v2.1): after a
  // recording the same domain stays in the middle, so a double tap cannot record the next one.
  useEffect(() => {
    if (!selectId) return;
    const i = habits.findIndex((h) => h.id === selectId.id);
    if (i >= 0) setSel(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectId]);
  const pick = (i: number) => {
    setMany(null);
    setSel(((i % n) + n) % n);
  };
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (n === 0) return null;
  const cur = habits[Math.min(sel, n - 1)]!;

  const items = habits.map((h, i) => {
    let d = i - sel;
    if (d > n / 2) d -= n;
    if (d < -n / 2 + 0.5) d += n;
    const a = Math.min(3, Math.abs(d));
    const hidden = Math.abs(d) > 3;
    // RTL: the next domains are to the left of the one in the middle.
    const offset = d === 0 ? 0 : d > 0 ? -DIST[a]! : DIST[a]!;
    return { h, i, d, a, hidden, offset, size: SIZE[a]! };
  });
  const isBrachot = cur.kind === 'brachot' || cur.id === 'blessings-20' || cur.id === 'blessings-50';

  return (
    <section aria-label="התחומים שלי היום" className="flex flex-col gap-1" data-testid="habit-roller">
      <div
        className="relative h-[186px] -mx-4 overflow-hidden touch-pan-y select-none"
        onPointerDown={(e) => (drag.current = { x: e.clientX, moved: false })}
        onPointerMove={(e) => {
          if (drag.current && Math.abs(e.clientX - drag.current.x) > 8) drag.current.moved = true;
        }}
        onPointerUp={(e) => {
          const start = drag.current;
          drag.current = null;
          if (!start?.moved) return;
          const dx = e.clientX - start.x;
          if (Math.abs(dx) > 36) pick(sel + (dx > 0 ? 1 : -1)); // RTL: a swipe to the right brings the next
        }}
        onPointerCancel={() => (drag.current = null)}
      >
        {items.map(({ h, i, d, a, hidden, offset, size }) => {
          const frac = h.needed > 0 ? Math.min(1, h.value / h.needed) : 0;
          const ring = h.private ? '#5B9BE6' : ds.limeDeep;
          const center = d === 0;
          const move = reduced ? undefined : 'left 380ms cubic-bezier(.2,.8,.2,1), top 380ms cubic-bezier(.2,.8,.2,1), width 380ms cubic-bezier(.2,.8,.2,1), height 380ms cubic-bezier(.2,.8,.2,1), opacity 200ms';
          const check = center ? 34 : Math.max(18, Math.round(size * 0.32));
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => {
                if (drag.current?.moved) return;
                pick(i);
              }}
              aria-pressed={center}
              aria-label={h.private ? `${h.title}: מונה פרטי` : `${h.title}: ${Math.min(h.value, h.needed)} מתוך ${h.needed}${h.done ? ', הושלם' : ''}`}
              tabIndex={hidden ? -1 : 0}
              className="absolute rounded-full bg-surface p-0"
              style={{
                width: size,
                height: size,
                left: `calc(50% + ${offset}px - ${size / 2}px)`,
                top: TOP[a],
                opacity: hidden ? 0 : 1,
                pointerEvents: hidden ? 'none' : undefined,
                boxShadow: center ? '0 12px 30px rgba(22,33,58,0.14)' : '0 4px 12px rgba(22,33,58,0.10)',
                transition: move,
              }}
              data-testid={center ? 'roller-center' : 'roller-item'}
            >
              <OpenRing frac={frac} stroke={center ? 7 : a === 1 ? 8 : 9} color={ring} />
              <img
                src={rollerPicture(h)}
                alt=""
                className="absolute left-1/2 -translate-x-1/2 object-contain"
                style={{ width: size * (center ? 0.48 : 0.58), height: size * (center ? 0.48 : 0.58), top: center ? size * 0.14 : size * 0.21 }}
              />
              {center ? (
                <span aria-hidden="true" className="absolute inset-x-3 text-center text-[15px] font-extrabold text-ink truncate" style={{ top: size * 0.64 }} data-testid="roller-center-label">
                  {h.short ?? h.title}
                </span>
              ) : null}
              {h.done && !h.private ? (
                <span
                  aria-hidden="true"
                  className="absolute rounded-full bg-lime-deep border-2 border-surface flex items-center justify-center"
                  style={center ? { width: check, height: check, left: size / 2 - check / 2, bottom: -check / 2 + 4 } : { width: check, height: check, top: -2, right: -2 }}
                  data-testid="roller-done"
                >
                  <AppIcon name="check" size={Math.round(check * 0.56)} color={ds.white} strokeWidth={3} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <section aria-labelledby="roller-card-title" className="relative bg-surface rounded-[26px] px-4 pt-3 pb-4 shadow-[0_8px_28px_rgba(22,33,58,0.09)]" data-testid="roller-card">
        <div className="flex flex-row items-center justify-between">
          <button type="button" onClick={() => pick(sel - 1)} aria-label="התחום הקודם" className="w-11 h-11 rounded-full flex items-center justify-center">
            <AppIcon name="chevronRight" size={22} color={ds.inkMuted} />
          </button>
          <h2 id="roller-card-title" className="flex flex-col items-center text-center min-w-0">
            {cur.kind === 'lashon' ? (
              <span className="text-[30px] font-bold text-ink leading-tight" data-testid="roller-lashon-time">
                {speechText ?? 'עוד לא התחלת'}
              </span>
            ) : (
              <span dir="ltr" className="text-[34px] font-bold text-ink leading-none">
                {Math.min(cur.value, cur.needed)}
                <span className="text-[20px] font-medium text-ink-muted">/{cur.needed}</span>
              </span>
            )}
            <span className="text-[20px] font-extrabold text-ink mt-1">{cur.title}</span>
            {cur.note || (cur.done && !cur.private) ? (
              <span className={`text-[14px] ${cur.done && !cur.private ? 'font-bold text-lime-ink' : 'text-ink-muted'}`}>{cur.note ?? 'הושלם היום'}</span>
            ) : null}
          </h2>
          <button type="button" onClick={() => pick(sel + 1)} aria-label="התחום הבא" className="w-11 h-11 rounded-full flex items-center justify-center">
            <AppIcon name="chevronLeft" size={22} color={ds.inkMuted} />
          </button>
        </div>

        {cur.id === 'three-prayers' ? (
          <div role="group" aria-label="תפילות היום" className="grid grid-cols-3 gap-2 mt-3">
            {PRAYERS.map((p) => {
              const on = prayersToday.has(p.key);
              return (
                <button
                  key={p.key}
                  type="button"
                  disabled={on || locked}
                  onClick={() => onRecordAction(p.key)}
                  aria-label={`${p.name}${on ? ', נרשם' : ', לרישום'}`}
                  className={`min-w-0 flex flex-col items-center gap-1 pt-2.5 pb-3 px-1 rounded-[22px] border-2 ${on ? 'border-lime-deep bg-lime-soft' : 'border-line bg-surface'}`}
                  data-testid={`prayer-${p.key}`}
                >
                  <img src={PRAYER_ILLUSTRATION[p.key]} alt="" className="w-12 h-12" />
                  <span className="text-[17px] font-bold text-ink">{p.name}</span>
                  <span className={`text-[13px] font-bold ${on ? 'text-lime-ink' : 'text-brand'}`}>{on ? 'נרשם ✓' : 'לסימון'}</span>
                </button>
              );
            })}
          </div>
        ) : isBrachot ? (
          many !== null ? (
            <div className="flex flex-row items-center gap-2 mt-3" role="group" aria-label="כמה ברכות יחד">
              <button type="button" onClick={() => setMany((m) => Math.max(2, (m ?? 2) - 1))} aria-label="פחות" className="w-12 h-12 rounded-full bg-canvas text-[24px] font-bold text-ink">
                −
              </button>
              <span className="w-12 text-center text-[24px] font-bold text-ink" aria-live="polite" data-testid="roller-many-count">
                {many}
              </span>
              <button type="button" onClick={() => setMany((m) => Math.min(50, (m ?? 2) + 1))} aria-label="יותר" className="w-12 h-12 rounded-full bg-canvas text-[24px] font-bold text-ink">
                +
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  onRecordBlessings(many);
                  setMany(null);
                }}
                className="flex-1 min-h-[52px] rounded-[18px] bg-brand text-white text-[17px] font-bold"
                data-testid="roller-many-add"
              >
                הוספה
              </button>
            </div>
          ) : (
            <div className="flex flex-row gap-2 mt-3">
              <button type="button" disabled={locked} onClick={() => onRecordAction('blessing')} className="flex-1 min-h-[52px] rounded-[18px] bg-brand text-white text-[17px] font-bold flex flex-row items-center justify-center gap-2" data-testid="roller-blessing">
                <AppIcon name="plus" size={20} color={ds.white} strokeWidth={2.6} />
                ברכה אחת
              </button>
              <button type="button" disabled={locked} onClick={() => setMany(3)} className="min-h-[52px] px-4 rounded-[18px] border-2 border-brand text-brand text-[15px] font-bold" data-testid="roller-many">
                כמה יחד
              </button>
              <button type="button" onClick={onOpenBlessings} aria-label="100 ברכות – למסך המלא" className="min-h-[52px] w-12 rounded-[18px] bg-brand-soft flex items-center justify-center">
                <AppIcon name="chevronLeft" size={20} color={ds.brand} />
              </button>
            </div>
          )
        ) : cur.kind === 'lashon' ? (
          <button type="button" onClick={onOpenSpeech} className="w-full mt-3 min-h-[52px] rounded-[18px] bg-brand-soft text-brand text-[17px] font-bold" data-testid="roller-lashon">
            {speechText ? 'למסך הפרטי' : 'התחלת מעקב'}
          </button>
        ) : cur.kind === 'chanukah' ? (
          <button
            type="button"
            disabled={cur.done || locked}
            onClick={() => onRecordAction('chanukahCandles')}
            className={`w-full mt-3 min-h-[54px] rounded-[18px] text-[18px] font-bold ${cur.done ? 'bg-lime-soft text-lime-ink' : 'bg-brand text-white'}`}
            data-testid="roller-chanukah"
          >
            {cur.done ? 'נרשם היום ✓' : 'הדלקתי'}
          </button>
        ) : (
          <button
            type="button"
            disabled={cur.done || locked}
            onClick={() => onRecordHabit(cur.id)}
            className={`w-full mt-3 min-h-[54px] rounded-[18px] text-[18px] font-bold flex flex-row items-center justify-center gap-2 ${cur.done ? 'bg-lime-soft text-lime-ink' : 'bg-brand text-white active:bg-brand-press'}`}
            data-testid="roller-record"
          >
            {cur.done ? (
              <>
                <AppIcon name="check" size={20} color={ds.limeInk} strokeWidth={2.8} />
                נרשם היום
              </>
            ) : (
              actionText(cur.id, cur.needed)
            )}
          </button>
        )}
        {cur.private ? <p className="text-[12px] text-ink-muted text-center mt-2">פרטי · לא משותף ולא מדורג</p> : null}
      </section>
    </section>
  );
}

/** "כל התחומים": the whole wheel as a grid – a full alternative to turning it. */
export function AllDomainsSheet({ habits, onPick, onClose, onEditHabits }: { habits: RollerHabit[]; onPick: (id: string) => void; onClose: () => void; onEditHabits: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="כל התחומים" className="fixed inset-0 z-50 flex flex-col justify-end bg-[rgba(16,22,40,0.45)]" onClick={onClose}>
      <div dir="rtl" className="bg-surface rounded-t-[28px] px-4 pt-4 pb-[calc(20px+var(--sab,0px))] max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} data-testid="all-domains">
        <div className="flex flex-row items-center justify-between mb-3">
          <h2 className="text-[20px] font-bold text-ink">כל התחומים</h2>
          <button type="button" onClick={onClose} aria-label="סגירה" className="w-11 h-11 rounded-full flex items-center justify-center">
            <AppIcon name="close" size={20} color={ds.inkMuted} />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {habits.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onPick(h.id)}
              className={`flex flex-col items-center gap-1.5 rounded-[20px] p-3 border-2 ${h.done && !h.private ? 'border-lime-deep bg-lime-soft' : 'border-line bg-surface'}`}
              aria-label={h.private ? `${h.title}: מונה פרטי` : `${h.title}: ${Math.min(h.value, h.needed)} מתוך ${h.needed}`}
            >
              <img src={rollerPicture(h)} alt="" className="w-12 h-12 object-contain" />
              <span className="text-[14px] font-bold text-ink text-center leading-tight">{h.short ?? h.title}</span>
              <span className="text-[12px] text-ink-muted">{h.private ? 'פרטי' : h.done ? 'הושלם' : `${Math.min(h.value, h.needed)}/${h.needed}`}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onEditHabits} className="w-full mt-3 min-h-[48px] rounded-[18px] border-2 border-line text-ink text-[15px] font-bold" data-testid="edit-habits">
          שינוי ההרגלים שלי
        </button>
        <p className="text-[12px] text-ink-muted text-center mt-3">תחומים עונתיים, כמו חנוכה, מופיעים כשהם רלוונטיים.</p>
      </div>
    </div>
  );
}
