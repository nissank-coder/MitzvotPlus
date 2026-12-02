import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { accountApi } from '../backend/account';
import { supabaseClient } from '../backend/supabase';
import { CheerItem, cheerWord, learningTitle, togetherApi } from '../backend/together';
import { useAppStore } from '../store/AppStore';
import cheerSound from '../assets/sounds/cheer.mp3';
import { AppIcon } from './AppIcon';
import { Button } from './ds';

/**
 * "שכוייח!" – the moment a friend's יישר כוח reaches the user (owner's request, 28.11.2026): when the
 * app is opened or comes back to the front, new cheers are fetched once and celebrated big – the word
 * in the user's own tradition (nusach Ashkenaz: "שכוייח", otherwise "יישר כוח"), who gave it and for
 * what, confetti and a short vibration. The sound is the owner's own recording of "שכוייח"
 * (29.11.2026; src/assets/sounds/cheer.mp3, 1.5 s, trimmed and levelled). It plays with the word it
 * says – for nusach Ashkenaz; "יישר כוח" stays silent until it has its own recording – only while the
 * user's sound setting is on, and never on Shabbat or Yom Tov. "תודה" marks them seen on the server,
 * so they are not celebrated again on another phone.
 * Push notifications for a closed app come later (Firebase); this covers the open app.
 */
const POLL_MS = 45_000;
/** A recording per word: the voice says what the screen says. */
const SOUND_FOR: Record<string, string | undefined> = { שכוייח: import.meta.env.VITE_CHEER_SOUND || cheerSound };
const SOUND_KEY = 'mitzvot_cheer_sound';
export const cheerSoundOn = () => {
  try {
    return globalThis.localStorage?.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
};
export const setCheerSound = (on: boolean) => {
  try {
    globalThis.localStorage?.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* not kept */
  }
};
/** Fired by screens after an action that may bring new cheers (e.g. a refresh in "לומדים יחד"). */
export const requestCheersCheck = () => window.dispatchEvent(new Event('mitzvot:cheers-check'));

/**
 * The sentence under the big word: from whom, and for what. Said without a verb ("שכוייח מבתיה על
 * הלכה יומית"): the app does not know a friend's gender, and a name says nothing about it.
 */
export function cheersLine(items: CheerItem[], word: string): string {
  const names = [...new Set(items.map((i) => i.from))];
  const who = names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} ו${names[1]}` : `${names[0]} ועוד ${names.length - 1}`;
  if (items.length === 1) {
    const it = items[0]!;
    return it.kind === 'learning' ? `${word} מ${who} על ${learningTitle(it.action, it.track)}` : `${word} מ${who} באתגר הלימוד`;
  }
  return `${word} ${items.length === 2 ? 'פעמיים' : `${items.length} פעמים`} מ${who}`;
}

const COLORS = ['#71E000', '#263A80', '#F4B942', '#E9EEFA', '#4FA300', '#C7D2F0'];

export default function CheersCelebration() {
  const { space, state, calendar } = useAppStore();
  const [items, setItems] = useState<CheerItem[] | null>(null);
  const [soundOn, setSoundOn] = useState(cheerSoundOn);
  const busy = useRef(false);
  const shownIds = useRef(new Set<string>());
  const word = cheerWord(state.profile.nusach);
  const rest = calendar.rest.active;
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const check = useCallback(async () => {
    if (busy.current || items || document.visibilityState === 'hidden') return;
    busy.current = true;
    try {
      const sb = await supabaseClient();
      const api = accountApi(sb);
      const u = await api.currentUser();
      if (!u || space !== `user:${u.id}`) return;
      const c = await api.consent().catch(() => null);
      if (!c?.social) return;
      const fresh = (await togetherApi(sb).cheers(true)).filter((i) => !shownIds.current.has(i.id));
      if (fresh.length) setItems(fresh);
    } catch {
      /* offline or signed out: try again later */
    } finally {
      busy.current = false;
    }
  }, [items, space]);

  useEffect(() => {
    const first = window.setTimeout(() => void check(), 2500);
    const t = window.setInterval(() => void check(), POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void check();
    const onAsk = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', onAsk); // Capacitor: the app came back to the front
    window.addEventListener('online', onAsk);
    window.addEventListener('mitzvot:cheers-check', onAsk);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('resume', onAsk);
      window.removeEventListener('online', onAsk);
      window.removeEventListener('mitzvot:cheers-check', onAsk);
    };
  }, [check]);

  // The moment itself: a short vibration and (if added, allowed and not on Shabbat / Yom Tov) the sound.
  useEffect(() => {
    if (!items) return;
    void (async () => {
      try {
        const { Haptics, NotificationType } = await import('@capacitor/haptics');
        await Haptics.notification({ type: NotificationType.Success });
      } catch {
        navigator.vibrate?.([30, 60, 90]);
      }
    })();
    const sound = SOUND_FOR[word];
    if (sound && soundOn && !rest) {
      const audio = new Audio(sound);
      audio.volume = 0.9;
      void audio.play().catch(() => undefined); // the browser refused to play: silence, the moment stays
    }
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const confetti = useMemo(
    () =>
      Array.from({ length: reduced ? 0 : 70 }, (_, i) => ({
        left: `${(i * 37) % 100}%`,
        delay: `${(i % 14) * 0.09}s`,
        duration: `${2.4 + (i % 7) * 0.25}s`,
        drift: `${((i % 9) - 4) * 14}px`,
        spin: `${360 + (i % 5) * 120}deg`,
        color: COLORS[i % COLORS.length]!,
        w: 6 + (i % 3) * 3,
        h: 10 + (i % 4) * 2,
      })),
    [reduced, items], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (!items) return null;
  const close = () => {
    const shown = items;
    for (const i of shown) shownIds.current.add(i.id);
    setItems(null);
    void (async () => {
      try {
        await togetherApi(await supabaseClient()).markCheersSeen(shown.map((i) => i.id));
      } catch {
        /* offline: shown here already; the server marks them on the next "תודה" */
      }
    })();
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(23,35,68,0.55)] px-6" role="dialog" aria-modal="true" aria-labelledby="cheer-title" data-testid="cheers-celebration">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {confetti.map((c, i) => (
          <span
            key={i}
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
      <div dir="rtl" className="relative w-full max-w-[360px] rounded-[28px] bg-brand text-white px-6 pt-7 pb-5 flex flex-col items-center gap-3 text-center ds-shadow-strong">
        <span className="w-16 h-16 rounded-full bg-lime flex items-center justify-center" aria-hidden="true">
          <AppIcon name="heart" size={30} color="#172344" strokeWidth={2.6} />
        </span>
        <h2 id="cheer-title" className="text-[46px] leading-none font-black tracking-tight" style={{ animation: reduced ? undefined : 'cheer-pop 520ms cubic-bezier(.2,.9,.3,1.3) both' }} data-testid="cheers-word">
          {word}!
        </h2>
        <p className="text-[17px] font-bold leading-snug" data-testid="cheers-line">
          {cheersLine(items, word)}
        </p>
        {items.length > 1 ? (
          <ul className="w-full flex flex-col gap-1 text-[14px] text-on-brand-muted">
            {items.slice(0, 4).map((i) => (
              <li key={i.id}>
                {i.from} · {i.kind === 'learning' ? learningTitle(i.action, i.track) : 'באתגר'}
              </li>
            ))}
          </ul>
        ) : null}
        <Button onClick={close} variant="lime" className="w-full mt-2" data-testid="cheers-thanks">
          תודה!
        </Button>
        {SOUND_FOR[word] ? (
          <button
            type="button"
            className="min-h-[44px] text-[13px] text-on-brand-muted underline underline-offset-4"
            onClick={() => {
              setCheerSound(!soundOn);
              setSoundOn(!soundOn);
            }}
            data-testid="cheers-sound"
          >
            {soundOn ? 'צליל: פועל · לכיבוי' : 'צליל: כבוי · להפעלה'}
            {rest ? ' (בשבת ובחג – בלי צליל)' : ''}
          </button>
        ) : null}
      </div>
    </div>
  );
}
