import React, { useEffect, useMemo, useState } from 'react';
import { cheerHaptic, cheerSoundOn, playCheer } from '../lib/cheerSound';
import { useAppStore } from '../store/AppStore';

/**
 * A domain's goal reached (owner's request, 03.12.2026): confetti, a big "שכוייח!" and the owner's
 * recording of it, once per completion – a habit done for today, the blessing goal, the daily goal.
 * It sits over the screen for a moment and never takes a tap: the message with "ביטול" stays usable
 * under it. The sound follows the sound setting and is never played on Shabbat or Yom Tov; confetti
 * and the pop are off with reduced motion. Nothing is recorded or changed here.
 */
const COLORS = ['#5BD39A', '#1E4F96', '#F3B42F', '#E4ECF8', '#1F9D6B', '#FF8A8A'];
const SHOW_MS = 2600;

export function GoalBurst() {
  const { celebration, calendar } = useAppStore();
  const [shown, setShown] = useState<{ id: number; title: string } | null>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const id = celebration?.id;
  const reached = celebration && (celebration.kind === 'habit' || celebration.kind === 'goal');

  useEffect(() => {
    if (!reached || id === undefined) return;
    setShown({ id, title: celebration!.title });
    void cheerHaptic();
    if (cheerSoundOn() && !calendar.rest.active) playCheer();
    // Its own timer: the message under it may be dismissed or undone sooner – the burst still ends.
    window.setTimeout(() => setShown((s) => (s?.id === id ? null : s)), SHOW_MS);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const confetti = useMemo(
    () =>
      Array.from({ length: reduced ? 0 : 64 }, (_, i) => ({
        left: `${(i * 37) % 100}%`,
        delay: `${(i % 12) * 0.07}s`,
        duration: `${1.9 + (i % 6) * 0.2}s`,
        drift: `${((i % 9) - 4) * 14}px`,
        spin: `${360 + (i % 5) * 120}deg`,
        color: COLORS[i % COLORS.length]!,
        w: 6 + (i % 3) * 3,
        h: 10 + (i % 4) * 2,
      })),
    [reduced, shown?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (!shown) return null;
  return (
    <div className="fixed inset-0 z-[70] pointer-events-none flex items-center justify-center" aria-hidden="true" data-testid="goal-burst">
      <div className="absolute inset-0 overflow-hidden">
        {confetti.map((c, i) => (
          <span
            key={`${shown.id}-${i}`}
            className="absolute top-0 rounded-[2px]"
            style={{
              left: c.left,
              width: c.w,
              height: c.h,
              background: c.color,
              animation: `confetti-fall ${c.duration} ease-in ${c.delay} 1 both`,
              ['--drift' as string]: c.drift,
              ['--spin' as string]: c.spin,
            }}
          />
        ))}
      </div>
      <div
        key={shown.id}
        dir="rtl"
        className="relative rounded-[28px] bg-brand text-white px-8 py-6 flex flex-col items-center gap-1.5 text-center ds-shadow-strong max-w-[320px]"
        style={{ animation: reduced ? undefined : 'cheer-pop 520ms cubic-bezier(.2,.9,.3,1.3) both' }}
      >
        <span className="text-[44px] leading-none font-black tracking-tight" data-testid="goal-burst-word">
          שכוייח!
        </span>
        <span className="text-[16px] font-bold text-on-brand-muted leading-snug" data-testid="goal-burst-title">
          {shown.title}
        </span>
      </div>
    </div>
  );
}
