import React, { useEffect, useState } from 'react';
import { AppIcon } from '../components/AppIcon';
import { LevelBar } from '../components/LevelBar';
import { AllDomainsSheet, HabitRoller, RollerHabit, rollerPicture } from '../components/HabitRoller';
import { elapsed } from '../lib/speechTimer';
import { ILL } from '../lib/illustrations';
import { TopBar } from '../components/TopBar';
import { encouragement, habitAdvances } from '../lib/encourage';
import { BackfillSheet } from '../components/BackfillSheet';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { needsMinyanChoice, useRecordFlow } from '../components/RecordFlow';
import { HabitEditorSheet } from '../components/gameplay';
import { Button, IconBadge, Meter, Num, SectionTitle, Surface } from '../components/ds';
import { UnsavedMark } from '../components/SaveStatusBanner';
import { TodayCard } from '../components/TodayCard';
import { TodayPlanCard } from '../components/TodayPlanCard';
import { ideaForDay, loadPracticalIdeas, PRACTICAL_CATEGORY, PracticalIdea } from '../content/practical';
import { DVAR_TORAH_AVAILABLE } from '../content/registry';
import { formatTime } from '../lib/dates';
import { habitById, recordPlan } from '../lib/habits';
import { useAppStore } from '../store/AppStore';
import { partialPhrase } from '../store/feedback';
import { ReminderOffer } from '../components/ReminderOffer';
import { ds } from '../theme';
import { FeatureKey } from '../types';
import { BIRKON } from '../lib/birkon';

type Props = {
  onOpenFeature: (feature: Exclude<FeatureKey, null>, param?: string) => void;
  onOpenProfile: () => void;
  onOpenProgress: () => void;
  onOpenTracks: () => void;
  onQuickAdd: () => void;
  /** "לומדים יחד" (social builds only; the card's code is loaded by App, never in a production build). */
  socialCard?: React.ReactNode;
};

/**
 * "היום" – design round 1 (26.11.2026, direction: active+), made compact in round 13 (review §5):
 * what did I do today (the chosen habits, one leading figure, partial progress), the one next step,
 * then – still on the first screen – blessings, learning and the speech guard; the habit rows,
 * the week and today's journal follow. Every number comes from the user's own log; points are
 * secondary, never the headline.
 *
 * Recording (round 13, U5): every entry point goes through the shared flow (RecordFlow) – a prayer
 * is never recorded without the minyan choice. The next-step button ignores a second tap for a
 * moment, so a double tap cannot record the habit that moves into its place.
 */
export function HomeScreen({ onOpenFeature, onOpenProfile, onOpenProgress, onOpenTracks, onQuickAdd, socialCard }: Props) {
  const { state, derived, calendar, addAction, addBlessings, removeLog } = useAppStore();
  const [allOpen, setAllOpen] = useState(false);
  const [moreIdeas, setMoreIdeas] = useState(false);
  const [turnTo, setTurnTo] = useState<{ id: string; at: number } | null>(null);
  const { record, choose } = useRecordFlow();
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [habitsOpen, setHabitsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [allToday, setAllToday] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<{ id: string; title: string } | null>(null);
  const [ideas, setIdeas] = useState<PracticalIdea[]>([]);
  useEffect(() => {
    loadPracticalIdeas().then(setIdeas, () => setIdeas([]));
  }, []);

  const pending = calendar.pendingBackfill;
  const habits = derived.habitsToday;
  const target = derived.habitTarget;
  const done = derived.habitsDoneToday;
  const activeChallenge = derived.challenges.find((c) => c.state === 'active');
  const idea = ideaForDay(ideas, derived.todayKey, habits.map((h) => h.sel.id));
  const ideaTitle = idea ? `${habitById(idea.habit)?.title ?? ''}: רעיון היום` : '';
  const ideaDone = idea ? derived.todayLogs.some((l) => l.title === ideaTitle) : false;
  const firstDay = derived.totalCount === 0;
  const returning = derived.activityStreak === 0 && derived.totalCount > 0;
  const hour = calendar.now.getHours();
  const greeting = hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : 'ערב טוב';

  // The next step (review 02.12, §6): an undone habit that moves an active challenge first, then the
  // first undone one. A habit already recorded today is never the main suggestion.
  const activeIds = derived.challenges.filter((c) => c.state === 'active').map((c) => c.def.id);
  const undone = habits.filter((h) => !h.done);
  const preferred = undone.find((h) => habitAdvances(habitById(h.sel.id)?.domain, h.sel.id, activeIds)) ?? undone[0];
  const nextHabit = preferred;
  const cheer = encouragement({ activeChallenges: derived.challenges.filter((c) => c.state === 'active'), level: derived.level, todayGoalMet: derived.todayGoalMet });

  // "I did it" never records something the user did not choose (S10-01): ambiguous habits ask
  // which prayer was said, a prayer asks "in a minyan or not", other habits open their screen.
  const recordHabit = (id: string) => {
    const plan = recordPlan(id);
    const def = habitById(id);
    if (!plan || !def) return;
    // "לקריאה" only opens – today's portion straight away; the reader records only on "קראתי".
    if (plan.kind === 'open') onOpenFeature(plan.feature, plan.feature === 'tehillim' ? 'today' : undefined);
    else if (plan.kind === 'choose') choose(def.title, plan.actions);
    else record(plan.action);
  };
  const weekGoalDays = derived.week.days.filter((d) => derived.progressContext.goalMet(d.key)).length;

  const headline = !derived.hasHabits
    ? null
    : target === 0
      ? 'היום אין הרגל יומי. ההרגלים שלך נמדדים בשבוע'
      : derived.todayGoalMet
        ? 'היעד של היום הושלם. יישר כוח'
        : firstDay
          ? 'מתחילים: מה כבר עשית היום?'
          : returning
            ? 'ברוך השב. כל יום הוא התחלה'
            : target - done === 1
              ? 'עוד הרגל אחד להשלמת היום'
              : `עוד ${target - done} הרגלים להשלמת היום`;
  const todayShown = allToday ? derived.todayLogs : derived.todayLogs.slice(0, TODAY_ROWS);
  // Round 14 (review v4 §5): the leading figure counts whole habits; partial progress is said too.
  const inProgress = habits.find((h) => !h.done && h.needed > 1 && h.value > 0);

  // The wheel (design v2.1): the chosen habits; 100 ברכות when it is not one of them; the private
  // speech counter once started (and not hidden from home); a seasonal domain while it is relevant.
  const hasBlessingHabit = habits.some((h) => h.sel.id === 'blessings-20' || h.sel.id === 'blessings-50');
  const speech = state.speech;
  const speechMs = speech.since !== null ? elapsed(speech, calendar.now.getTime()).ms : 0;
  const speechDays = Math.floor(speechMs / 86_400_000);
  const speechHours = Math.floor((speechMs % 86_400_000) / 3_600_000);
  const speechText = speech.since === null ? null : speechDays > 0 ? `${speechDays === 1 ? 'יום' : `${speechDays} ימים`} ו־${speechHours} שעות` : `${speechHours} שעות`;
  const candles = calendar.day.chanukahCandles;
  const litToday = derived.todayLogs.some((l) => l.actionKey === 'chanukahCandles');
  const domains: RollerHabit[] = [
    ...habits.map((h) => ({ id: h.sel.id, title: h.title, short: SHORT[h.sel.id], value: h.value, needed: h.needed, done: h.done })),
    ...(hasBlessingHabit
      ? []
      : [{ id: 'brachot-100', kind: 'brachot' as const, title: '100 ברכות', short: 'ברכות', value: derived.blessingTotal, needed: state.blessingGoal, done: derived.blessingTotal >= state.blessingGoal, note: `יעד אישי: ${state.blessingGoal}` }]),
    ...(speech.since !== null && state.settings.speechOnHome !== false
      ? [{ id: 'lashon', kind: 'lashon' as const, private: true, title: 'שמירת הלשון', short: 'לשון', value: speechHours, needed: 24, done: false, note: 'מונה פרטי' }]
      : []),
    ...(candles ? [{ id: 'chanukah', kind: 'chanukah' as const, title: `נר ${candles} של חנוכה`, short: 'חנוכה', value: litToday ? 1 : 0, needed: 1, done: litToday }] : []),
  ];
  const suggestions: Array<{ key: string; title: string; sub: string; action: string; picture: string; onPress: () => void }> = [
    ...derived.weeklyHabits
      .filter((h) => !h.doneToday && h.daysThisWeek < h.perWeek)
      .map((h) => ({
        key: `weekly-${h.sel.id}`,
        title: h.title,
        sub: `${Math.min(h.daysThisWeek, h.perWeek)} מתוך ${h.perWeek} השבוע`,
        action: actionLabel(h.sel.id, 1).text,
        picture: rollerPicture({ id: h.sel.id, title: h.title, value: 0, needed: 1, done: false }),
        onPress: () => recordHabit(h.sel.id),
      })),
    ...(DVAR_TORAH_AVAILABLE && !derived.torahCompletedToday ? [{ key: 'torah', title: 'דבר תורה', sub: '', action: 'לקריאה', picture: ILL.parasha, onPress: () => onOpenFeature('torah') }] : []),
    ...(!derived.learnedToday ? [{ key: 'learning', title: 'לימוד קצר להיום', sub: '', action: 'לקריאה', picture: ILL.study, onPress: () => onOpenFeature('learning') }] : []),
    ...(activeChallenge
      ? [{ key: 'challenge', title: activeChallenge.def.title, sub: '', action: 'לאתגר', picture: ILL.trophy, onPress: onOpenTracks }]
      : derived.joinableChallenges.length > 0
        ? [{ key: 'challenge', title: derived.joinableChallenges[0]!.title, sub: '', action: 'לאתגרים', picture: ILL.trophy, onPress: onOpenTracks }]
        : []),
  ];

  const quickRow = (
    <div className="flex flex-row items-center gap-2">
      <button type="button" onClick={onQuickAdd} className="min-h-[44px] px-4 rounded-full bg-brand text-white text-[15px] font-bold flex flex-row items-center gap-1.5 shadow-[0_6px_14px_rgba(30,79,150,0.28)]" aria-label="תיעוד מהיר – הוספת פעולה" data-testid="quick-log">
        <AppIcon name="plus" size={18} color={ds.white} strokeWidth={2.6} />
        תיעוד מהיר
      </button>
      {derived.hasHabits && domains.length > 1 ? (
        <button type="button" onClick={() => setAllOpen(true)} className="min-h-[44px] px-4 rounded-full bg-surface border border-line text-ink text-[15px] font-bold" data-testid="all-domains-open">
          כל התחומים
        </button>
      ) : null}
      {derived.hasHabits ? (
        <span className="mr-auto text-[13px] text-ink-muted">
          היום{' '}
          <span dir="ltr" className="inline-block font-bold text-ink" style={{ unicodeBidi: 'isolate' }} data-testid="home-today-count">
            {`${done}/${target}`}
          </span>
        </span>
      ) : null}
    </div>
  );

  return (
    <div dir="rtl" className="flex-1 bg-canvas px-4 pb-10 pt-3 flex flex-col gap-3">
      {/* 1. Who and when – the redesign's top bar: name, points, the figure into the personal area */}
      <TopBar onOpenProfile={onOpenProfile} onOpenProgress={onOpenProgress} />
      <div className="flex flex-col -mt-1">
        <h1 className="text-[21px] font-bold text-ink leading-tight truncate">
          {greeting}, {state.userName}
        </h1>
        <span className="text-[14px] text-ink-muted">
          {calendar.day.hebrewDate}
          {calendar.day.parsha ? ` · ${calendar.day.parsha}` : ''}
        </span>
      </div>
      {/* 1b. Personal progress – one level, its bar and the distance to the next (review 02.12, §3–4) */}
      <Surface tone="brand" as="section" aria-label="ההתקדמות שלי" className="!bg-brand-deep px-4 py-3.5 flex flex-col gap-3 rounded-[22px] shadow-[0_8px_22px_rgba(23,57,110,0.25)]">
        <LevelBar level={derived.level} onOpen={onOpenProgress} onBrand prominent />
        {derived.hasHabits ? (
          <div className="flex flex-row items-center gap-3 text-[15px] font-bold">
            <span className="flex-1">
              השבוע: <span className="text-[19px] font-extrabold">{weekGoalDays}</span> ימי יעד
            </span>
            <span className="flex flex-row items-center gap-1.5 text-on-brand-muted">
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-lime" />
              {derived.goalStreak > 0 ? `רצף ${derived.goalStreak} ימים` : derived.bestGoalStreak > 0 ? 'חוזרים לקצב – כל יום נספר' : 'רצף מתחיל היום'}
            </span>
          </div>
        ) : null}
        {cheer ? (
          <p className="text-[13px] font-bold text-lime" data-testid="home-encouragement">
            {cheer}
          </p>
        ) : null}
      </Surface>

      {pending.length > 0 ? (
        <button type="button" onClick={() => setBackfillOpen(true)} className="w-full rounded-[var(--radius-card)] bg-ink text-white px-4 py-3 flex flex-row items-center gap-3 text-right">
          <IconBadge name="flame" tone="onBrand" size={36} />
          <span className="flex-1 text-[16px] font-extrabold">שבוע טוב! מה עשית ב{pending.length > 1 ? 'חג' : 'שבת'}?</span>
          <AppIcon name="chevronLeft" size={20} color={ds.white} />
        </button>
      ) : null}

      {/* 3. The domain roller (design v2.1) – "תיעוד מהיר" and "כל התחומים" under it, so it sits higher */}
      {derived.hasHabits ? (
        <>
          <p className="sr-only" aria-live="polite">{headline}</p>
          {inProgress && !derived.todayGoalMet ? (
            <span className="sr-only" data-testid="hero-partial">
              בדרך: {partialPhrase(inProgress)}
            </span>
          ) : null}
          {habits.length === 0 ? (
            <Surface as="section" aria-label="היעד שלי היום" className="p-4 flex flex-row items-center gap-3 rounded-[22px]" data-testid="home-no-daily">
              <img src={ILL.sun} alt="" className="w-12 h-12" />
              <span className="flex-1 text-[16px] font-bold text-ink">{headline}</span>
            </Surface>
          ) : null}
          <HabitRoller
            habits={domains}
            startId={nextHabit?.sel.id}
            selectId={turnTo}
            prayersToday={new Set(derived.todayLogs.filter((l) => !l.backfill).map((l) => l.actionKey ?? ''))}
            locked={calendar.rest.active}
            actionText={(id, needed) => actionLabel(id, needed).text}
            onRecordHabit={recordHabit}
            onRecordAction={(key) => record(key)}
            onRecordBlessings={addBlessings}
            onOpenBlessings={() => onOpenFeature('blessings')}
            onOpenSpeech={() => onOpenFeature('speech')}
            speechText={speechText}
          />

          {quickRow}
          <PrayerBooks onOpen={onOpenFeature} />

          {/* 4. Suggestions for today: two, the rest one tap away – computed from what is still open */}
          {suggestions.length > 0 ? (
            <section aria-label="הצעות להיום" className="flex flex-col gap-2" data-testid="home-suggestions">
              <div className="flex flex-row items-center justify-between">
                <h2 className="text-[18px] font-extrabold text-ink">הצעות להיום</h2>
                {suggestions.length > 2 ? (
                  <button type="button" onClick={() => setMoreIdeas((v) => !v)} aria-expanded={moreIdeas} className="min-h-[44px] px-2 text-[14px] font-bold text-brand" data-testid="more-suggestions">
                    {moreIdeas ? 'פחות' : 'עוד הצעות'}
                  </button>
                ) : null}
              </div>
              {(moreIdeas ? suggestions : suggestions.slice(0, 2)).map((sg) => (
                <button key={sg.key} type="button" onClick={sg.onPress} className="w-full min-h-[60px] rounded-[20px] bg-surface border border-line px-3 flex flex-row items-center gap-3 text-right shadow-[0_4px_14px_rgba(22,33,58,0.06)]" data-testid="home-suggestion">
                  <img src={sg.picture} alt="" className="w-10 h-10" />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="text-[16px] font-extrabold text-ink truncate">{sg.title}</span>
                    {sg.sub ? <span className="text-[13px] text-ink-muted truncate">{sg.sub}</span> : null}
                  </span>
                  <span className="text-[14px] font-bold text-brand">{sg.action}</span>
                </button>
              ))}
            </section>
          ) : null}
        </>
      ) : (
        <>
        <Surface tone="brand" as="section" aria-label="היעד שלי היום" className="p-4 flex flex-col gap-3 rounded-[var(--radius-hero)]">
          <span className="text-[12px] font-bold text-on-brand-muted">היעד שלי היום</span>
          <span className="text-[19px] font-extrabold">
            <Num>{derived.todayCount}</Num> מתוך <Num>{state.dailyGoal}</Num> פעולות שונות
          </span>
          <Meter value={derived.todayCount} max={state.dailyGoal} onBrand label="יעד יומי" />
          <div className="rounded-[16px] bg-white/10 border border-white/15 p-3 flex flex-col gap-2">
            <span className="text-[15px] font-extrabold">חדש: יעד לפי 2–3 הרגלים שתבחר</span>
            <span className="text-[13px] text-on-brand-muted">ההיסטוריה והנקודות נשמרות. היעד החדש יחול מהיום.</span>
            <Button variant="lime" className="self-start" onClick={() => setHabitsOpen(true)}>
              בחירת הרגלים
            </Button>
          </div>
        </Surface>
        {quickRow}
        <PrayerBooks onOpen={onOpenFeature} />
        </>
      )}

      {/* 7. What was recorded today – every entry reachable for a correction (U6), with undo here */}
      <Surface as="section" aria-label="נרשם היום" className="px-4 pt-3 pb-2 flex flex-col shadow-none">
        <SectionTitle title="נרשם היום" action={derived.todayLogs.length > 0 ? 'כל ההיסטוריה' : undefined} onAction={onOpenProgress} />
        {derived.todayLogs.length === 0 ? (
          <div className="py-3 flex flex-col gap-3">
            <Button variant="primary" icon="plus" className="self-start" onClick={onQuickAdd}>
              רישום פעולה ראשונה
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col">
            {todayShown.map((log) => (
              <li key={log.id} className="flex flex-row items-center gap-2 min-h-[52px] border-t border-line first:border-t-0">
                <span className="flex-1 min-w-0 text-[15px] font-bold text-ink truncate">
                  {log.title} <UnsavedMark logId={log.id} />
                </span>
                <span className="num text-[13px] text-ink-muted">{formatTime(log.createdAt)}</span>
                <button
                  type="button"
                  onClick={() => setPendingRemove({ id: log.id, title: log.title })}
                  aria-label={`ביטול: ${log.title}`}
                  className="w-11 h-11 rounded-full flex items-center justify-center active:bg-canvas"
                >
                  <AppIcon name="close" size={16} color={ds.inkMuted} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {derived.todayLogs.length > TODAY_ROWS ? (
          <Button variant="ghost" size="sm" className="self-start" aria-expanded={allToday} onClick={() => setAllToday((v) => !v)}>
            {allToday ? 'פחות' : `הצגת כל ${derived.todayLogs.length} הרישומים של היום`}
          </Button>
        ) : null}
        {derived.todayLogs.length > 0 ? (
          <p className="text-[12px] text-ink-muted pb-2">
            <Num>{derived.todayPoints}</Num> נקודות התמדה היום · <Num>{derived.todayEntries}</Num> רישומים
          </p>
        ) : null}
      </Surface>

      {/* Practical idea – only approved content in production; drafts only in internal builds */}
      {idea ? (
        <Surface className={`p-4 flex flex-col gap-2 shadow-none ${idea.status === 'DRAFT' ? 'border-dashed' : ''}`}>
          <div className="flex flex-row items-center justify-between gap-2">
            <span className="text-[12px] font-bold text-ink-muted">רעיון מעשי ליום · {PRACTICAL_CATEGORY[idea.category]}</span>
            {idea.status === 'DRAFT' ? <span className="text-[11px] font-bold text-amber-ink bg-amber-soft rounded px-2 py-0.5">טיוטה פנימית · לא מאושר</span> : null}
          </div>
          <p className="text-[15px] font-bold text-ink leading-6">{idea.text}</p>
          <Button
            variant={ideaDone ? 'ghost' : 'secondary'}
            size="sm"
            className="self-start"
            disabled={ideaDone}
            onClick={() => {
              const def = habitById(idea.habit);
              if (def && def.logAction !== 'blessing') addAction(def.logAction, { title: ideaTitle });
            }}
          >
            {ideaDone ? 'נרשם ✓' : 'עשיתי'}
          </Button>
        </Surface>
      ) : null}

      {/* Learning together – at the bottom of the screen (owner's request, 03.12.2026) */}
      {socialCard}
      <ReminderOffer />

      {/* Tools: zmanim, the blessing guide, the calendar checklist */}
      <Surface className="overflow-hidden shadow-none">
        <button
          type="button"
          onClick={() => setToolsOpen((v) => !v)}
          aria-expanded={toolsOpen}
          className="w-full min-h-[56px] px-4 flex flex-row items-center gap-3 text-right"
        >
          <IconBadge name="calendar" tone="muted" size={36} />
          <span className="flex-1 text-[16px] font-extrabold text-ink">זמני היום ומצוות לפי הלוח</span>
          <AppIcon name={toolsOpen ? 'chevronUp' : 'chevronDown'} size={18} color={ds.inkMuted} />
        </button>
        {toolsOpen ? (
          <div className="px-3 pb-3 flex flex-col gap-3">
            <div className="flex flex-row flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => onOpenFeature('prayers')}>זמני תפילה</Button>
              <Button variant="secondary" size="sm" onClick={() => onOpenFeature('blessingGuide')}>איזו ברכה?</Button>
            </div>
            <TodayCard onOpenZmanim={() => onOpenFeature('prayers')} />
            <TodayPlanCard />
          </div>
        ) : null}
      </Surface>

      <ConfirmDialog
        open={pendingRemove !== null}
        destructive
        title="ביטול רישום"
        message={pendingRemove ? `להסיר את "${pendingRemove.title}" מהיומן?` : ''}
        confirmLabel="הסרה"
        cancelLabel="השארה"
        onConfirm={() => {
          if (pendingRemove) removeLog(pendingRemove.id);
          setPendingRemove(null);
        }}
        onClose={() => setPendingRemove(null)}
      />
      {backfillOpen ? <BackfillSheet days={pending} onClose={() => setBackfillOpen(false)} /> : null}
      {habitsOpen ? <HabitEditorSheet onClose={() => setHabitsOpen(false)} /> : null}
      {allOpen ? (
        <AllDomainsSheet
          habits={domains}
          onPick={(id) => {
            setTurnTo({ id, at: Date.now() });
            setAllOpen(false);
          }}
          onClose={() => setAllOpen(false)}
          onEditHabits={() => {
            setAllOpen(false);
            setHabitsOpen(true);
          }}
        />
      ) : null}
    </div>
  );
}

/** Short names under the roller's neighbours. */
const SHORT: Record<string, string> = {
  'three-prayers': 'תפילות',
  'prayer-any': 'תפילה',
  'learn-daily': 'לימוד',
  'learn-track': 'לימוד',
  'mitzvah-study': 'מצוות',
  'blessings-20': 'ברכות',
  'blessings-50': 'ברכות',
  'birkat-hamazon': 'ברהמ״ז',
  'speech-awareness': 'דיבור',
};

/** Today's journal on Home: the newest rows, the rest one tap away (U6). */
const TODAY_ROWS = 5;

/**
 * סידור, תהילים, ברכון – three big buttons on the home screen (owner's request, 03.12.2026).
 * They only open the texts; nothing is recorded by opening.
 */
function PrayerBooks({ onOpen }: { onOpen: Props['onOpenFeature'] }) {
  const books = [
    { key: 'siddur', title: 'סידור', img: ILL.siddur, open: () => onOpen('siddur') },
    { key: 'tehillim', title: 'תהילים', img: ILL.tehillim, open: () => onOpen('tehillim') },
    { key: 'birkon', title: 'ברכון', img: ILL.brachot, open: () => onOpen('siddur', BIRKON) },
  ];
  return (
    <section aria-label="סידור, תהילים וברכון" className="grid grid-cols-3 gap-2.5" data-testid="home-books">
      {books.map((b) => (
        <button
          key={b.key}
          type="button"
          onClick={b.open}
          className="min-h-[104px] rounded-[22px] bg-surface border border-line shadow-[0_4px_14px_rgba(22,33,58,0.06)] flex flex-col items-center justify-center gap-1.5 active:bg-brand-soft"
          data-testid={`home-book-${b.key}`}
        >
          <img src={b.img} alt="" className="w-12 h-12" />
          <span className="text-[17px] font-extrabold text-ink">{b.title}</span>
        </button>
      ))}
    </section>
  );
}

/**
 * The words of a habit's record button say what it opens (review §5): a prayer habit "רישום
 * תפילה", a habit of several entries "עוד אחת", a habit with its own screen "פתיחה", else "רשמתי".
 */
function actionLabel(habitId: string, needed: number): { text: string; plus: boolean } {
  const plan = recordPlan(habitId);
  if (plan?.kind === 'choose' || (plan?.kind === 'log' && needsMinyanChoice(plan.action))) return { text: 'רישום תפילה', plus: needed > 1 };
  if (plan?.kind === 'open') return { text: plan.feature === 'tehillim' ? 'לקריאה' : 'ללימוד', plus: false };
  if (needed > 1) return { text: plan?.kind === 'log' && plan.action === 'blessing' ? 'עוד ברכה' : 'עוד אחת', plus: true };
  return { text: 'רשמתי', plus: false };
}


