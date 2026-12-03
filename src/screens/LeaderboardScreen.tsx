import React, { useCallback, useEffect, useState } from 'react';
import { accountApi } from '../backend/account';
import { supabaseClient } from '../backend/supabase';
import { togetherApi, TogetherApi, Leaderboard, LeaderboardPeriod } from '../backend/together';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Segmented } from '../components/Segmented';
import { AvatarFigure } from '../components/Avatar';
import { AppIcon } from '../components/AppIcon';
import { ILL } from '../lib/illustrations';
import { cityById } from '../data/locations';
import { useAppStore } from '../store/AppStore';
import { ds } from '../theme';

/**
 * "טבלת הצדיקים" (owner's decision 02.12.2026): friendly competition among friends, by participation
 * DAYS that each person confirms with "השתתפתי היום". Opt-in, off by default; only friends who joined
 * see each other; no kind of act is sent or shown. Leaving deletes the days on the server. Social
 * builds only (lazy-loaded); the server functions are in supabase/migrations/20261204000001_leaderboard.sql.
 */
type Boot =
  | { state: 'loading' }
  | { state: 'signed-out' }
  | { state: 'other-space' }
  | { state: 'offline' }
  | { state: 'no-consent' }
  | { state: 'ready'; together: TogetherApi };

const PERIODS: Array<{ value: LeaderboardPeriod; label: string }> = [
  { value: 'week', label: 'השבוע' },
  { value: 'month', label: 'החודש' },
  { value: 'all', label: 'מאז ההצטרפות' },
];
const codeOf = (e: unknown) => (e as { code?: string })?.code;
const errText = (e: unknown) =>
  codeOf(e) === 'offline' ? 'אין חיבור לרשת. אפשר לנסות שוב כשיהיה.' : codeOf(e) === 'rate_limited' ? 'יותר מדי ניסיונות. אפשר לנסות שוב מאוחר יותר.' : 'משהו לא עבד. אפשר לנסות שוב.';

export default function LeaderboardScreen({ onOpenProfile, onOpenTogether }: { onOpenProfile: () => void; onOpenTogether: () => void }) {
  const { state, space, calendar } = useAppStore();
  const tz = cityById(state.profile.cityId).tzid;
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const [period, setPeriod] = useState<LeaderboardPeriod>('week');
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void supabaseClient().then(async (sb) => {
      const api = accountApi(sb);
      const user = await api.currentUser();
      if (cancelled) return;
      if (!user) return setBoot({ state: 'signed-out' });
      if (space !== `user:${user.id}`) return setBoot({ state: 'other-space' });
      try {
        const consent = await api.consent();
        if (cancelled) return;
        setBoot(consent.social ? { state: 'ready', together: togetherApi(sb) } : { state: 'no-consent' });
      } catch {
        if (!cancelled) setBoot({ state: 'offline' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [space]);

  const together = boot.state === 'ready' ? boot.together : null;
  const load = useCallback(async () => {
    if (!together) return;
    try {
      setBoard(await together.leaderboard(period, tz));
      setError(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [together, period, tz]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <div dir="rtl" className="flex-1 px-4 pt-3 pb-28 flex flex-col gap-3" data-testid="leaderboard">
      {children}
    </div>
  );
  const intro = (title: string, body: string, action?: React.ReactNode) =>
    shell(
      <section className="rounded-[26px] bg-surface p-5 flex flex-col items-center text-center gap-3 ds-shadow" data-testid="leaderboard-intro">
        <img src={ILL.trophy} alt="" className="w-20 h-20" />
        <h2 className="text-[21px] font-bold text-ink">{title}</h2>
        <p className="text-[15px] leading-6 text-ink-muted">{body}</p>
        {action}
        {error ? <p role="alert" className="text-[14px] font-bold text-[#B42318]">{error}</p> : null}
      </section>,
    );

  if (boot.state === 'loading') return shell(<p className="text-ink-muted text-center py-8">טוען…</p>);
  if (boot.state === 'signed-out' || boot.state === 'other-space')
    return intro('טבלת הצדיקים והצדיקות', 'מתחרים בחברותא: מי השתתף ביותר ימים. כדי להצטרף צריך חשבון.', (
      <button type="button" onClick={onOpenProfile} className="min-h-[50px] px-6 rounded-[18px] bg-brand text-white text-[16px] font-bold">
        כניסה לחשבון
      </button>
    ));
  if (boot.state === 'offline') return intro('טבלת הצדיקים והצדיקות', 'אין חיבור לרשת. הטבלה תוצג כשהחיבור יחזור.');
  if (boot.state === 'no-consent')
    return intro('טבלת הצדיקים והצדיקות', 'הטבלה היא חלק מ"לומדים יחד". קודם מצטרפים שם, עם שם תצוגה ואישור שיתוף, ואז אפשר להצטרף לטבלה.', (
      <button type="button" onClick={onOpenTogether} className="min-h-[50px] px-6 rounded-[18px] bg-brand text-white text-[16px] font-bold">
        ללומדים יחד
      </button>
    ));
  if (!board) return shell(error ? <p role="alert" className="text-center py-8 text-ink-muted">{error}</p> : <p className="text-ink-muted text-center py-8">טוען…</p>);
  if (board.state === 'not_joined')
    return intro(
      'טבלת הצדיקים והצדיקות',
      'מי השתתף ביותר ימים – החשבון שלך וחברים שהצטרפו לטבלה. ביום שבו השתתפת, נוגעים ב"השתתפתי היום". בטבלה רואים רק שם תצוגה ומספר ימים, לא מה נעשה. אפשר לצאת בכל רגע, והימים יימחקו.',
      <button type="button" disabled={busy} onClick={() => act(() => together!.setLeaderboard(true))} className="min-h-[50px] px-6 rounded-[18px] bg-brand text-white text-[16px] font-bold" data-testid="leaderboard-join">
        הצטרפות לטבלה
      </button>,
    );

  const rest = calendar.rest.active;
  const meRow = board.rows.find((r) => r.me);
  return shell(
    <>
      <section className="rounded-[26px] bg-brand-deep text-white p-4 flex flex-row items-center gap-3 shadow-[0_8px_22px_rgba(23,57,110,0.25)]">
        <img src={ILL.trophy} alt="" className="w-14 h-14 shrink-0" />
        <div className="flex-1 min-w-0 flex flex-col">
          <span className="text-[13px] text-on-brand-muted">ימי השתתפות {PERIODS.find((p) => p.value === period)?.label}</span>
          <span className="text-[24px] font-bold leading-tight" data-testid="leaderboard-mine">
            {meRow ? `${meRow.days} ${meRow.days === 1 ? 'יום' : 'ימים'}` : '—'}
            {meRow && board.rows.length > 1 ? <span className="text-[15px] font-medium text-on-brand-muted"> · מקום {meRow.rank}</span> : null}
          </span>
        </div>
      </section>

      <button
        type="button"
        disabled={busy || (rest && !board.today)}
        onClick={() => act(() => together!.markParticipation(!board.today, tz))}
        aria-pressed={board.today}
        className={`min-h-[56px] rounded-[18px] text-[18px] font-bold flex flex-row items-center justify-center gap-2 ${board.today ? 'bg-lime-soft text-lime-ink border-2 border-lime-deep' : 'bg-brand text-white'}`}
        data-testid="participated-today"
      >
        {board.today ? (
          <>
            <AppIcon name="check" size={20} color={ds.limeInk} strokeWidth={2.8} />
            השתתפתי היום · נגיעה לביטול
          </>
        ) : rest ? (
          'שבת וחג – לא רושמים'
        ) : (
          'השתתפתי היום'
        )}
      </button>

      <Segmented label="תקופה" value={period} options={PERIODS} onChange={(v) => setPeriod(v as LeaderboardPeriod)} />

      <ol className="rounded-[22px] bg-surface ds-shadow flex flex-col" aria-label="טבלת הצדיקים והצדיקות">
        {board.rows.map((r) => (
          <li key={`${r.rank}-${r.name}-${r.me}`} className={`flex flex-row items-center gap-3 px-4 min-h-[60px] border-t border-line first:border-t-0 ${r.me ? 'bg-brand-soft' : ''}`} data-testid="leaderboard-row">
            <span className={`w-8 h-8 rounded-full flex items-center justify-center text-[15px] font-bold ${r.rank === 1 && r.days > 0 ? 'bg-gold text-ink' : 'bg-canvas text-ink-muted'}`}>{r.rank}</span>
            {/* A friend's gender is not known – never guessed: the initial; my own row uses my figure. */}
            {r.me ? (
              <AvatarFigure gender={state.profile.gender} size={36} />
            ) : (
              <span aria-hidden="true" className="w-9 h-9 rounded-full bg-brand-soft text-brand text-[16px] font-bold flex items-center justify-center">
                {r.name.trim().charAt(0)}
              </span>
            )}
            <span className="flex-1 min-w-0 text-[16px] font-bold text-ink truncate">
              {r.name}
              {r.me ? <span className="text-[13px] font-medium text-brand"> (אני)</span> : null}
            </span>
            <span className="text-[15px] font-bold text-ink">
              {r.days} <span className="text-[13px] font-medium text-ink-muted">{r.days === 1 ? 'יום' : 'ימים'}</span>
            </span>
          </li>
        ))}
      </ol>
      {board.rows.length < 2 ? (
        <p className="text-[14px] text-ink-muted text-center">
          עוד אין חברים בטבלה. מזמינים חבר ב"לומדים יחד", והוא מופיע כאן כשהוא מצטרף לטבלה.
        </p>
      ) : null}
      {error ? <p role="alert" className="text-[14px] font-bold text-[#B42318] text-center">{error}</p> : null}
      <p className="text-[13px] text-ink-muted text-center">רואים רק שם תצוגה ומספר ימים. אין כאן מה עשית ומתי.</p>
      <button type="button" onClick={() => setConfirmLeave(true)} className="self-center min-h-[44px] px-4 text-[14px] font-bold text-ink-muted underline" data-testid="leaderboard-leave">
        יציאה מהטבלה
      </button>
      <ConfirmDialog
        open={confirmLeave}
        title="לצאת מטבלת הצדיקים והצדיקות?"
        message="ימי ההשתתפות שלך יימחקו מהשרת, וחברים לא יראו אותך בטבלה. אפשר להצטרף שוב, מההתחלה."
        confirmLabel="יציאה ומחיקה"
        cancelLabel="ביטול"
        destructive
        onConfirm={() => {
          setConfirmLeave(false);
          void act(() => together!.setLeaderboard(false));
        }}
        onCancel={() => setConfirmLeave(false)}
        onClose={() => setConfirmLeave(false)}
      />
    </>,
  );
}
