import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { FontSizeControl, ReviewNotice, TextReader } from '../components/TextReader';
import { FeatureScreen } from '../components/ui';
import { AppIcon } from '../components/AppIcon';
import { loadTehillim, rangeLabel, TehillimPack, TehillimRange, tehillimForDay } from '../content/packs';
import { SOCIAL_ENABLED } from '../config/features';
import { readSnapshot } from '../backend/togetherCache';
import { hebrewNumeral } from '../lib/dates';
import { tehillimRefId } from '../lib/metrics';
import { useAppStore } from '../store/AppStore';
import { ds } from '../theme';

/**
 * Tehillim – the whole book, offline (design v2.1 reader flow):
 *  - Opening ("לקריאה", a chapter, "המשך קריאה") never records anything.
 *  - "קראתי" records ONCE (a second tap, even a fast double tap, does not record again).
 *  - After recording, a panel says what moved – the daily habit, a personal challenge, the points,
 *    and "תהילים יחד" (counted by the server after the next sync) – with "ביטול הרישום", which removes
 *    the entry and with it everything it moved.
 *  - "סימנייה" keeps the portion on this device only, for "המשך קריאה".
 */
type Props = { onBack: () => void; onOpenProfile: () => void; initial?: string };
type View = { kind: 'list' } | { kind: 'read'; ranges: TehillimRange[]; label: string };

const num = (n: number) => hebrewNumeral(n);

export function TehillimScreen({ onBack, onOpenProfile, initial }: Props) {
  const { state, calendar, derived, space, addAction, removeLog, updateSettings, celebration, dismissCelebration } = useAppStore();
  const [pack, setPack] = useState<TehillimPack | null>(null);
  const [failed, setFailed] = useState(false);
  const today = tehillimForDay(calendar.day.hebrewDay, calendar.day.hebrewMonthLength);
  const todayLabel = rangeLabel(today, num);
  const [view, setView] = useState<View>(initial === 'today' ? { kind: 'read', ranges: today, label: todayLabel } : { kind: 'list' });
  // What the entry just recorded moved (shown until the reader is left or the entry is undone).
  const [logged, setLogged] = useState<{ refId: string; at: number; before: Record<string, number> } | null>(null);
  const recording = useRef(false);

  useEffect(() => {
    loadTehillim().then(setPack, () => setFailed(true));
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setLogged(null);
    recording.current = false;
  }, [view]);

  const chapters = useMemo(() => {
    if (!pack || view.kind !== 'read') return [];
    const out: Array<{ chapter: number; firstVerse: number; verses: string[] }> = [];
    for (const r of view.ranges) {
      for (let c = r.from; c <= r.to; c += 1) {
        const ch = pack.chapters[c - 1];
        if (!ch) continue;
        const [a, b] = r.verses ?? [1, ch.verses.length];
        out.push({ chapter: c, firstVerse: a, verses: ch.verses.slice(a - 1, b) });
      }
    }
    return out;
  }, [pack, view]);

  // Each reading is recorded with the exact chapters (refId), so the same portion is not counted
  // twice in a day and chapters read can be tracked over time (lib/metrics tehillimCoverage).
  const viewRef = view.kind === 'read' ? tehillimRefId(view.ranges) : null;
  const saidToday = viewRef !== null && derived.todayLogs.some((l) => l.actionKey === 'tehillim' && l.refId === viewRef);
  useEffect(() => {
    recording.current = false; // the store answered (recorded, or undone): the button may act again
  }, [saidToday]);
  const markSaid = (label: string) => {
    if (view.kind !== 'read' || saidToday || recording.current) return;
    recording.current = true;
    const before = Object.fromEntries(derived.challenges.filter((c) => c.state === 'active').map((c) => [c.enrollment.instanceId, c.value]));
    setLogged({ refId: tehillimRefId(view.ranges), at: Date.now(), before });
    addAction('tehillim', { title: `תהילים ${label}`, refId: tehillimRefId(view.ranges) });
  };

  const entry = logged ? derived.todayLogs.find((l) => l.actionKey === 'tehillim' && l.refId === logged.refId) : undefined;
  // One celebration (design v2.1): the panel IS this entry's feedback. A message about the same entry
  // (the goal, an achievement, a new level joining it) is folded into the panel's lines, not stacked on it.
  const [joined, setJoined] = useState<string[]>([]);
  useEffect(() => setJoined([]), [logged?.refId, logged?.at]);
  useEffect(() => {
    if (!entry || !celebration) return;
    const mine = celebration.logIds?.includes(entry.id) || (celebration.kind !== 'saved' && logged && celebration.id >= logged.at);
    if (!mine) return;
    const extra = [celebration.kind === 'award' && !celebration.logIds?.length ? celebration.title : null, ...(celebration.lines ?? [])].filter(
      (l): l is string => Boolean(l) && !/^נרשם/.test(l as string),
    );
    if (celebration.kind === 'award' && celebration.logIds?.length && /^עלית לרמת/.test(celebration.title)) extra.unshift(celebration.title);
    if (extra.length) setJoined((cur) => [...cur, ...extra.filter((l) => !cur.includes(l))]);
    dismissCelebration();
  }, [entry, celebration, logged, dismissCelebration]);
  const moved = useMemo(() => {
    if (!entry || !logged) return [];
    const lines: string[] = [];
    const habit = derived.habitsToday.find((h) => h.sel.id === 'tehillim');
    if (habit) lines.push(habit.done ? 'יעד התהילים היומי הושלם' : `יעד התהילים: ${habit.value} מתוך ${habit.needed}`);
    for (const c of derived.challenges.filter((x) => x.state === 'active' && x.value > (logged.before[x.enrollment.instanceId] ?? x.value)))
      lines.push(`${c.def.title}: ${Math.min(c.value, c.target)} מתוך ${c.target}`);
    if (SOCIAL_ENABLED && space.startsWith('user:')) {
      const mine = readSnapshot(space.slice(5))?.mine;
      if (mine?.challenges.some((c) => c.definition === 'tehillim-5-of-7' && c.state === 'active'))
        lines.push('תהילים יחד: היום ייספר אחרי הסנכרון הבא');
    }
    lines.push(entry.points > 0 ? (entry.points === 1 ? 'נוספה נקודה אחת' : `נוספו ${entry.points} נקודות`) : 'בלי נקודות נוספות היום (כבר נספר)');
    return [...lines, ...joined.filter((l) => !lines.includes(l))];
  }, [entry, logged, derived, space, joined]);

  const bookmark = state.settings.tehillimBookmark ?? null;
  const marked = view.kind === 'read' && bookmark !== null && tehillimRefId(bookmark.ranges) === viewRef;
  const toggleBookmark = () => {
    if (view.kind !== 'read') return;
    updateSettings({ tehillimBookmark: marked ? null : { ranges: view.ranges, label: view.label, at: Date.now() } });
  };
  const oneChapter = view.kind === 'read' && chapters.length === 1;

  return (
    <FeatureScreen
      title={view.kind === 'read' ? `תהילים ${view.label}` : 'תהילים'}
      subtitle="כל הספר, עובד גם בלי אינטרנט"
      icon="book"
      onBack={view.kind === 'read' && initial !== 'today' ? () => setView({ kind: 'list' }) : onBack}
      onOpenProfile={onOpenProfile}
    >
      {failed ? <p dir="rtl" className="text-ink-muted">לא ניתן לטעון את ספר תהילים.</p> : null}
      {!pack && !failed ? <p dir="rtl" className="text-ink-muted p-4">טוען…</p> : null}

      {pack && view.kind === 'list' ? (
        <>
          {bookmark ? (
            <Card className="p-4 mb-4">
              <button
                type="button"
                dir="rtl"
                onClick={() => setView({ kind: 'read', ranges: bookmark.ranges, label: bookmark.label })}
                className="w-full flex flex-row items-center gap-3 text-right min-h-[48px]"
                data-testid="tehillim-continue"
              >
                <AppIcon name="bookmark" size={22} color={ds.brand} />
                <span className="flex-1 flex flex-col">
                  <span className="text-[15px] font-black text-ink">המשך קריאה</span>
                  <span className="text-[13px] text-ink-muted">תהילים {bookmark.label}</span>
                </span>
                <span className="text-brand text-[14px] font-black">לקריאה</span>
              </button>
            </Card>
          ) : null}
          <Card className="p-4 mb-4">
            <SectionHeader title="תהילים היום" icon="calendar" actionLabel={calendar.day.hebrewDate} />
            <p dir="rtl" className="text-ink text-[16px] font-black">פרקים {todayLabel}</p>
            <p dir="rtl" className="text-ink-muted text-[12px] mt-1">לפי חלוקת הספר לימי החודש העברי</p>
            <button
              type="button"
              onClick={() => setView({ kind: 'read', ranges: today, label: todayLabel })}
              className="w-full min-h-[48px] mt-3 rounded-full bg-brand text-white text-[15px] font-black"
              data-testid="tehillim-today"
            >
              לקריאת תהילים היום
            </button>
          </Card>

          <Card className="p-4">
            <SectionHeader title="כל הפרקים" icon="book" />
            <div dir="rtl" className="grid grid-cols-6 gap-2">
              {pack.chapters.map((c) => (
                <button
                  key={c.chapter}
                  type="button"
                  aria-label={`פרק ${num(c.chapter)}`}
                  onClick={() => setView({ kind: 'read', ranges: [{ from: c.chapter, to: c.chapter }], label: num(c.chapter) })}
                  className="h-11 rounded-[12px] bg-canvas border border-line text-ink text-[14px] font-black hover:bg-brand-soft"
                >
                  {num(c.chapter)}
                </button>
              ))}
            </div>
          </Card>
        </>
      ) : null}

      {pack && view.kind === 'read' ? (
        <>
          <div className="flex flex-row-reverse items-center justify-between mb-3 gap-2">
            <FontSizeControl />
            <button
              type="button"
              onClick={toggleBookmark}
              aria-pressed={marked}
              aria-label={marked ? 'הסרת הסימנייה' : 'סימנייה – להמשך קריאה'}
              className={`w-11 h-11 rounded-full border flex items-center justify-center ${marked ? 'bg-brand-soft border-brand' : 'bg-surface border-line'}`}
              data-testid="tehillim-bookmark"
            >
              <AppIcon name="bookmark" size={18} color={marked ? ds.brand : ds.inkMuted} />
            </button>
          </div>
          <ReviewNotice />
          <Card className="p-4">
            {chapters.map((ch, i) => (
              <section key={`${ch.chapter}-${ch.firstVerse}`} className={i > 0 ? 'mt-6 pt-5 border-t border-line' : ''}>
                <h2 dir="rtl" className="text-brand text-[15px] font-black mb-2">
                  פרק {num(ch.chapter)}
                </h2>
                <TextReader segments={ch.verses.map((v, k) => ({ text: `${num(ch.firstVerse + k)} ${v}` }))} />
              </section>
            ))}
            <p dir="ltr" className="text-[10px] text-ink-muted mt-4 text-left">
              {pack.source.versionTitle} · {pack.source.license} · דרך ספריא
            </p>
          </Card>

          {/* The explicit record – separate from opening and reading; once. */}
          <div className="sticky bottom-[calc(84px+var(--sab))] mt-3 flex flex-col gap-2" dir="rtl">
            {entry && moved.length ? (
              <Card className="p-4" data-testid="logged-panel">
                <p className="text-[15px] font-black text-ink flex flex-row items-center gap-2">
                  <AppIcon name="check" size={18} color={ds.limeInk} strokeWidth={2.8} />
                  נרשם: {entry.title}
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-[14px] text-ink" aria-label="מה התקדם">
                  {moved.map((l) => (
                    <li key={l} className="flex flex-row gap-2">
                      <span aria-hidden="true">·</span>
                      {l}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => {
                    removeLog(entry.id);
                    setLogged(null);
                  }}
                  className="mt-2 min-h-[44px] px-3 rounded-[12px] text-[14px] font-black text-brand bg-brand-soft"
                  data-testid="logged-undo"
                >
                  ביטול הרישום
                </button>
              </Card>
            ) : null}
            <button
              type="button"
              onClick={() => markSaid(view.label)}
              disabled={saidToday}
              className={`w-full min-h-[54px] rounded-[18px] text-[17px] font-black ds-shadow ${saidToday ? 'bg-lime-soft text-lime-ink' : 'bg-brand text-white'}`}
              data-testid="tehillim-read"
            >
              {saidToday ? 'נרשם היום ✓' : oneChapter ? 'קראתי את המזמור' : 'קראתי'}
            </button>
          </div>
        </>
      ) : null}
    </FeatureScreen>
  );
}
