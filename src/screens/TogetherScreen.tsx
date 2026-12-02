import React, { useCallback, useEffect, useRef, useState } from 'react';
import { accountApi, AccountApi, AccountUser, Consent } from '../backend/account';
import { supabaseClient } from '../backend/supabase';
import {
  Blocked,
  ChallengePreview,
  cheerWord,
  DEFINITION,
  DEFINITIONS,
  Definition,
  defOf,
  extractCode,
  Friend,
  FriendLearning,
  FriendPreview,
  Friends,
  GROUP_MAX,
  isCodeShape,
  learningTitle,
  localLearningDays,
  Member,
  Mine,
  MyChallenge,
  Progress,
  TEHILLIM_DEFINITION,
  togetherApi,
  TogetherApi,
} from '../backend/together';
import { readSnapshot, writeSnapshot } from '../backend/togetherCache';
import { requestCheersCheck } from '../components/CheersCelebration';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Button, IconBadge, Num, ScreenHeader, SectionTitle, Surface } from '../components/ds';
import { AppIcon } from '../components/AppIcon';
import { Bar } from '../components/gameplay';
import { cityById } from '../data/locations';
import { cityDateKey } from '../lib/jewishCalendar';
import { shareText } from '../native/shareSpeech';
import { useAppStore } from '../store/AppStore';
import type { TogetherTarget } from '../types';
import { ds } from '../theme';

/**
 * "לומדים יחד" – a private learning challenge for two, and friends (main decision doc §4; after the
 * first two-phone test, 28.11.2026). Real accounts and the real server only (staging builds with
 * VITE_SOCIAL=true); nothing here is demo data.
 *  - Joining needs an account, an explicit "yes" to sharing (what is shown, what is not) and to the
 *    terms (metric, period, comparison). Backup is turned on "from now" unless the user picks history.
 *  - Progress is the server's count of learning days from backed-up entries; this device's own count
 *    is shown next to it, so an entry not yet synced is visible as such.
 *  - Friends: one code for the first connection (sent through the system share sheet), an explicit
 *    yes on the other side, and from then on challenge invitations inside the app. A friend sees what
 *    I learned (the name of the learning and the day only) if I chose so, and can give יישר כוח on it.
 *  - Without a network the last confirmed state is shown (cached on the device), never "no challenge".
 *  - Reading never records: "ללימוד היום" opens the learning screen, where only "למדתי" records.
 */
type Props = { onBack: () => void; onOpenProfile: () => void; onOpenLearning: () => void; onOpenTehillim?: () => void; target?: TogetherTarget };
type Tab = 'challenges' | 'friends';
type View =
  | { kind: 'hub' }
  | { kind: 'invite'; code: string; expiresAt: string; purpose: 'challenge' | 'friend' | 'in-app' | 'group'; friendName?: string; definition?: Definition; back?: string }
  | { kind: 'new'; friendId?: string }
  | { kind: 'code' }
  | { kind: 'preview'; code: string; preview: ChallengePreview }
  | { kind: 'friend-preview'; code: string; preview: FriendPreview }
  | { kind: 'challenge'; id: string };
type Boot =
  | { state: 'loading' }
  | { state: 'signed-out' }
  | { state: 'other-space' }
  | { state: 'offline' }
  | { state: 'ready'; api: AccountApi; together: TogetherApi; user: AccountUser; consent: Consent; name: string };

const ERRORS: Record<string, string> = {
  offline: 'אין חיבור כרגע. מה שנרשם נשמר במכשיר; אפשר לנסות שוב.',
  rate_limited: 'יותר מדי ניסיונות. כדאי לנסות שוב בעוד כמה דקות.',
  consent_required: 'צריך לאשר את השיתוף לפני שממשיכים.',
  not_authenticated: 'צריך להיכנס שוב לחשבון.',
  unavailable: 'אי אפשר לעשות את זה כרגע.',
  group_full: 'הקבוצה מלאה: עד 6 משתתפים, כולל ההזמנות הפתוחות.',
};
const codeOf = (e: unknown) =>
  (e as { code?: string })?.code ?? (/group_full/.test(String((e as Error)?.message)) ? 'group_full' : /unavailable/.test(String((e as Error)?.message)) ? 'unavailable' : undefined);
const errText = (e: unknown) => {
  const code = codeOf(e);
  return (code && ERRORS[code]) || 'משהו לא עבד. אפשר לנסות שוב.';
};
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '');
const clock = (ms: number) => new Date(ms).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
const newRequestId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).toString();

/** The rank for challenges completed together (shown next to the points level; scoring unchanged). */
export function togetherRank(completed: number): string | null {
  if (completed >= 15) return 'עמוד של לימוד';
  if (completed >= 7) return 'חברותא קבועה';
  if (completed >= 3) return 'חברותא';
  if (completed >= 1) return 'צעד ראשון יחד';
  return null;
}

/** The result in words. 0–0 is a tie by the rule, but said as it is (the test of 28.11). A group: the place. */
export function outcomeText(
  result: { outcome: string; place?: number; of?: number } | null,
  mine: number,
  partnerName: string | undefined,
  definition: string = DEFINITION,
): string | null {
  if (!result) return null;
  const d = defOf(definition).days;
  if (result.of && result.of > 2 && result.outcome !== 'alone') {
    if (mine === 0 && result.outcome === 'tie') return `הפעם אף אחד בקבוצה לא רשם ${d} באתגר`;
    return result.outcome === 'tie' ? `מקום ראשון במשותף מתוך ${result.of}` : `מקום ${result.place ?? '–'} מתוך ${result.of}`;
  }
  if (result.outcome === 'first') return `צברת יותר ${d} הפעם`;
  if (result.outcome === 'tie') return mine === 0 ? `הפעם אף אחד מכם לא רשם ${d} באתגר` : `שוויון – לשניכם אותו מספר ${d}`;
  if (result.outcome === 'second') return `${partnerName ?? 'החבר'} צבר יותר ${d} הפעם`;
  return 'האתגר הסתיים';
}

export default function TogetherScreen({ onBack, onOpenProfile, onOpenLearning, onOpenTehillim, target = { kind: 'hub' } }: Props) {
  const { state, space, runSync } = useAppStore();
  const word = cheerWord(state.profile.nusach);
  const tz = cityById(state.profile.cityId).tzid;
  const todayKey = cityDateKey(new Date(), tz);
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  // Opened from the home card: straight to its item; "back" from that item returns to where it came from.
  const [view, setView] = useState<View>(target.kind === 'challenge' ? { kind: 'challenge', id: target.id } : { kind: 'hub' });
  const [tab, setTab] = useState<Tab>(target.kind === 'hub' && target.tab ? target.tab : 'challenges');
  const entry = useRef<View | null>(target.kind === 'challenge' ? { kind: 'challenge', id: target.id } : null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [friends, setFriends] = useState<Friends | null>(null);
  const [blocks, setBlocks] = useState<Blocked[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [offlineSince, setOfflineSince] = useState<number | null>(null); // the time of the state shown while offline
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'leave' | 'block' | 'stop' | 'remove' | 'block-friend'; userId?: string; name?: string } | null>(null);
  const pendingCheer = useRef<{ to: string; requestId: string } | null>(null);
  const pendingKudos = useRef(new Map<string, string>());

  // Account, consent and display name – the server's; offline, the last ones this device saw.
  useEffect(() => {
    let cancelled = false;
    void supabaseClient().then(async (sb) => {
      const api = accountApi(sb);
      const user = await api.currentUser();
      if (cancelled) return;
      if (!user) return setBoot({ state: 'signed-out' });
      if (space !== `user:${user.id}`) return setBoot({ state: 'other-space' });
      const together = togetherApi(sb);
      const snap = readSnapshot(user.id);
      let consent: Consent;
      try {
        consent = await api.consent();
      } catch {
        if (!cancelled) setBoot({ state: 'offline' }); // never "not agreed" just because the network is down
        return;
      }
      const name = await together.displayName().catch(() => snap?.name ?? '');
      if (cancelled) return;
      if (snap) {
        setMine(snap.mine ?? null);
        setFriends(snap.friends ?? null);
        setBlocks(snap.blocks ?? []);
      }
      setBoot({ state: 'ready', api, together, user, consent, name });
    });
    return () => {
      cancelled = true;
    };
  }, [space]);

  const ready = boot.state === 'ready' ? boot : null;
  const remember = useCallback(
    (patch: Parameters<typeof writeSnapshot>[1]) => {
      if (ready) writeSnapshot(ready.user.id, patch);
    },
    [ready],
  );
  /** A read from the server: offline keeps what is on screen (the cached state) and says so. */
  const fromServer = useCallback(async (fn: () => Promise<void>) => {
    try {
      await fn();
      setOfflineSince(null);
    } catch (e) {
      if (codeOf(e) === 'offline') setOfflineSince((t) => t ?? (ready ? readSnapshot(ready.user.id)?.savedAt ?? Date.now() : Date.now()));
      else throw e;
    }
  }, [ready]);
  const run = useCallback(async (fn: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (codeOf(e) === 'offline') setOfflineSince((t) => t ?? Date.now());
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }, []);
  // The store's runSync changes with every state change; read it through a ref so the loads below
  // (and the effects that use them) do not restart – and clear the messages – on every entry.
  const runSyncRef = useRef(runSync);
  runSyncRef.current = runSync;
  /** Sends this device's entries first (backup must be on), then reads the server's numbers. */
  const sync = useCallback(async () => {
    if (!ready || !ready.consent.cloudBackup) return;
    await runSyncRef.current(ready.api.remote(), true).catch(() => undefined);
  }, [ready]);
  const loadMine = useCallback(
    () =>
      fromServer(async () => {
        if (!ready) return;
        const m = await ready.together.mine();
        setMine(m);
        remember({ mine: m, name: ready.name });
      }),
    [ready, fromServer, remember],
  );
  const loadFriends = useCallback(
    () =>
      fromServer(async () => {
        if (!ready) return;
        const [f, b] = await Promise.all([ready.together.friends(), ready.together.blocks()]);
        setFriends(f);
        setBlocks(b);
        remember({ friends: f, blocks: b });
        requestCheersCheck();
      }),
    [ready, fromServer, remember],
  );
  const loadProgress = useCallback(
    async (id: string) => {
      if (!ready) return;
      await sync();
      await fromServer(async () => {
        const p = await ready.together.progress(id);
        setProgress(p);
        remember({ progress: { [id]: p } });
        requestCheersCheck();
      });
    },
    [ready, sync, fromServer, remember],
  );

  const consented = Boolean(ready?.consent.social && ready.consent.cloudBackup);
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!consented || !ready) {
      loadedFor.current = null; // after "stop sharing" and a new yes, read everything again
      return;
    }
    if (loadedFor.current === ready.user.id) return;
    loadedFor.current = ready.user.id; // once per account; later reads are the user's or the timers'
    void run(async () => {
      await sync();
      await loadMine();
      await loadFriends();
    });
  }, [consented, ready, run, sync, loadMine, loadFriends]);
  // Opened on an invitation from the home card: its details, or – if it is no longer valid – the hub with a word why.
  const invitationDone = useRef(false);
  useEffect(() => {
    if (!consented || !ready || target.kind !== 'invitation' || invitationDone.current) return;
    invitationDone.current = true;
    void run(async () => {
      const pv = await ready.together.preview(target.code);
      if (pv.state === 'ok' && pv.kind === 'challenge') {
        const v: View = { kind: 'preview', code: target.code, preview: pv };
        entry.current = v;
        setView(v);
      } else setNotice('ההזמנה הזו כבר לא בתוקף. אלה האתגרים שלך:');
    });
  }, [consented, ready, target, run]);
  // Back online: read again.
  useEffect(() => {
    const again = () => {
      if (!consented) return;
      void loadMine().catch(() => undefined);
      void loadFriends().catch(() => undefined);
      if (view.kind === 'challenge') void loadProgress(view.id).catch(() => undefined);
    };
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [consented, view, loadMine, loadFriends, loadProgress]);
  // While a challenge is on screen: refresh every 20 seconds (the partner's progress, cheers).
  useEffect(() => {
    if (view.kind !== 'challenge') return;
    const cached = ready ? readSnapshot(ready.user.id)?.progress?.[view.id] : undefined;
    if (cached) setProgress(cached);
    void run(() => loadProgress(view.id));
    const t = window.setInterval(() => void loadProgress(view.id).catch(() => undefined), 20_000);
    return () => window.clearInterval(t);
  }, [view, run, loadProgress]); // eslint-disable-line react-hooks/exhaustive-deps

  // The hub: friends and invitations change on the other phone – read again when the tab changes and
  // every 30 seconds while it is on screen (quietly; offline keeps the last state).
  useEffect(() => {
    if (!consented || view.kind !== 'hub') return;
    const t = window.setInterval(() => {
      void loadMine().catch(() => undefined);
      void loadFriends().catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(t);
  }, [consented, view.kind, loadMine, loadFriends]);
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) {
      firstTab.current = false;
      return;
    }
    if (!consented) return;
    void (tab === 'friends' ? loadFriends() : loadMine()).catch(() => undefined);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const offline = offlineSince !== null;
  const toHub = () => {
    setView({ kind: 'hub' });
    setProgress(null);
    void loadMine().catch(() => undefined);
    void loadFriends().catch(() => undefined);
  };
  const atEntry = entry.current !== null && entry.current.kind === view.kind && JSON.stringify(entry.current) === JSON.stringify(view);
  const header = (subtitle?: string) => <ScreenHeader title="חברים ואתגרים" subtitle={subtitle ?? 'לימוד ותהילים יחד – עם חבר או בקבוצה'} onBack={view.kind === 'hub' || atEntry ? onBack : toHub} />;
  const feedback = (
    <>
      {offline ? (
        <p role="status" className="rounded-[14px] bg-amber-soft text-amber-ink text-[14px] font-bold px-3 py-2.5 flex flex-row gap-2 items-start" data-testid="together-offline">
          <AppIcon name="cloud" size={18} color={ds.amberInk} strokeWidth={2.2} />
          <span>
            אין חיבור כרגע. מוצג המצב האחרון מהשרת ({clock(offlineSince!)}). מה שנרשם נשמר במכשיר ויישלח כשהחיבור יחזור.
          </span>
        </p>
      ) : null}
      {error && !(offline && error === ERRORS.offline) ? (
        <p role="alert" className="rounded-[14px] bg-danger-soft text-ink text-[14px] px-3 py-2.5" data-testid="together-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-[14px] bg-lime-soft text-lime-ink text-[14px] font-bold px-3 py-2.5" data-testid="together-notice">
          {notice}
        </p>
      ) : null}
    </>
  );
  const page = (children: React.ReactNode, subtitle?: string) => (
    <div dir="rtl" className="flex-1 bg-canvas px-4 pb-10 pt-3 flex flex-col gap-4" aria-busy={busy}>
      {header(subtitle)}
      {feedback}
      {children}
    </div>
  );

  if (boot.state === 'loading') return page(<p className="text-ink-muted">טוען…</p>);
  if (boot.state === 'offline')
    return page(
      <Surface className="p-5 flex flex-col gap-3" data-testid="together-offline-first">
        <IconBadge name="cloud" size={48} />
        <h2 className="text-[18px] font-extrabold text-ink">אין חיבור כרגע</h2>
        <p className="text-[15px] leading-6 text-ink">
          כדי להציג את האתגרים והחברים צריך חיבור לפחות פעם אחת במכשיר הזה. מה שנרשם נשמר במכשיר ויישלח כשהחיבור יחזור.
        </p>
      </Surface>,
    );
  if (boot.state === 'signed-out' || boot.state === 'other-space')
    return page(
      <Surface className="p-5 flex flex-col gap-3">
        <IconBadge name="community" size={48} />
        <h2 className="text-[19px] font-extrabold text-ink">אתגרים פרטיים עם חברים</h2>
        <p className="text-[15px] leading-6 text-ink">
          לימוד או תהילים, עם חבר אחד או בקבוצה של עד 6. כל אחד בקצב שלו, ורואים רק כמה ימים כל אחד צבר. כדי להתחיל צריך {boot.state === 'signed-out' ? 'להיכנס לחשבון' : 'לפתוח את נתוני החשבון במכשיר'}.
        </p>
        <Button onClick={onOpenProfile} icon="user">
          {boot.state === 'signed-out' ? 'כניסה לחשבון' : 'פתיחת החשבון'}
        </Button>
      </Surface>,
    );

  const r = ready!;
  if (!consented) return page(<ConsentView boot={r} busy={busy} run={run} onDone={(next) => setBoot(next)} onBack={onBack} />, 'לפני שמתחילים');

  /* ------------------------------ challenge ------------------------------ */
  if (view.kind === 'challenge') {
    const p = progress;
    if (!p) return page(<p className="text-ink-muted">{offline ? 'אין עדיין מצב שמור לאתגר הזה במכשיר.' : 'טוען את ההתקדמות…'}</p>);
    if (p.state === 'unavailable')
      return page(
        <Surface className="p-5 flex flex-col gap-3">
          <p className="text-ink">האתגר הזה כבר לא זמין לך.</p>
          <Button variant="secondary" className="self-start" onClick={() => ((entry.current = null), toHub())}>
            לכל האתגרים
          </Button>
        </Surface>,
      );
    const me = p.members.find((m) => m.isMe)!;
    const partner = p.members.find((m) => !m.isMe);
    const others = p.members.filter((m) => !m.isMe && m.visibility !== 'left');
    const def = defOf(p.definition);
    const group = Boolean(p.group);
    const local = localLearningDays(state.logs, p.startDate, p.endDate, p.today, p.definition);
    const myChallenge = mine?.challenges.find((c) => c.id === view.id);
    const joined = p.members.filter((m) => m.visibility !== 'left').length;
    const confirmed = me.days ?? 0;
    const cheer = (to: Member) =>
      run(async () => {
        const requestId = pendingCheer.current?.to === to.userId ? pendingCheer.current.requestId : newRequestId();
        pendingCheer.current = { to: to.userId, requestId }; // a retry after a network error is the same cheer
        const res = await r.together.cheer(view.id, to.userId, requestId);
        pendingCheer.current = null;
        setNotice(res === 'ok' || res === 'duplicate' ? `שלחת ${word} ל${to.name}` : res === 'already_today' ? `כבר שלחת ${word} היום` : 'אי אפשר לשלוח כרגע');
        await loadProgress(view.id);
      });
    const outcome = outcomeText(p.result, confirmed, partner?.name, p.definition);
    const goTo = p.definition === TEHILLIM_DEFINITION && onOpenTehillim ? onOpenTehillim : onOpenLearning;
    return page(
      <>
        <Surface tone="brand" className="p-4 flex flex-col gap-2 rounded-[var(--radius-hero)]" data-testid="together-hero">
          <span className="text-[12px] font-bold text-on-brand-muted">
            {def.title}
            {group ? ' · קבוצה' : ''} ·{' '}
            {p.state === 'finished'
              ? 'האתגר הסתיים'
              : p.state === 'pending'
                ? group
                  ? `ממתינים למשתתפים · ${joined} מתוך ${p.maxMembers ?? GROUP_MAX}`
                  : 'ממתין שהחבר יצטרף'
                : `יום ${dayIndex(p.startDate, p.today)} מתוך ${p.days} · ${fmt(p.startDate)}–${fmt(p.endDate)}`}
          </span>
          <span className="text-[19px] font-extrabold leading-snug" data-testid="together-headline">
            {p.state === 'finished'
              ? outcome
              : p.state === 'pending' && group
                ? p.createdByMe
                  ? joined >= 2
                    ? 'אפשר להתחיל, או לחכות לעוד משתתפים'
                    : 'מחכים שלפחות חבר אחד יצטרף'
                  : 'מחכים שמי שיצר את הקבוצה יתחיל'
                : partialText(confirmed, p.target, p.definition)}
          </span>
          {p.state === 'finished' ? (
            <span className="text-[14px] text-on-brand-muted">{p.result?.met ? `הגעת ליעד: ${p.target} ${def.days} ומעלה.` : `הפעם לא הגעת ל-${p.target} ימים – אפשר לנסות שוב.`}</span>
          ) : null}
        </Surface>

        {p.state === 'pending' && group && p.createdByMe ? (
          <Surface className="p-4 flex flex-col gap-2" aria-label="הקבוצה שלי" data-testid="together-group-pending">
            {myChallenge?.pendingInvitees?.length ? (
              <span className="text-[14px] text-ink">
                הוזמנו ועוד לא ענו: <span className="font-bold">{myChallenge.pendingInvitees.join(', ')}</span>
              </span>
            ) : null}
            <Button
              icon="check"
              disabled={busy || offline || joined < 2}
              onClick={() =>
                void run(async () => {
                  const res = await r.together.startGroup(view.id);
                  if (res.state !== 'started') return setError('כדי להתחיל צריך לפחות עוד משתתף אחד.');
                  setNotice('הקבוצה התחילה. בהצלחה לכולם!');
                  await loadProgress(view.id);
                  await loadMine();
                })
              }
              data-testid="together-group-start"
            >
              התחלה עכשיו
            </Button>
            <Button
              variant="secondary"
              icon="share"
              disabled={busy || offline || joined >= (p.maxMembers ?? GROUP_MAX)}
              onClick={() =>
                void run(async () => {
                  const inv = await r.together.addGroupInvite(view.id);
                  setView({ kind: 'invite', code: inv.code, expiresAt: inv.expiresAt, purpose: 'group', definition: p.definition, back: view.id });
                })
              }
              data-testid="together-group-code"
            >
              הזמנה בקוד לעוד משתתף
            </Button>
            <span className="text-[12px] text-ink-muted">עד {p.maxMembers ?? GROUP_MAX} משתתפים. קבוצה מלאה מתחילה מעצמה.</span>
          </Surface>
        ) : null}

        <Surface className="p-4 flex flex-col gap-4" aria-label="ההתקדמות המשותפת">
          <SectionTitle title={`${p.target} ${def.days} בתוך ${p.days} ימים`} />
          {p.members.map((m) => (
            <div key={m.userId} className="flex flex-col gap-1.5" data-testid={m.isMe ? 'together-me' : 'together-partner'}>
              <div className="flex flex-row items-baseline justify-between gap-2">
                <span className="text-[15px] font-extrabold text-ink">{m.isMe ? `${m.name} (את/ה)` : m.name}</span>
                <span className="text-[14px] font-bold text-ink">
                  {m.visibility === 'visible' ? (
                    <>
                      <Num>{m.days ?? 0}</Num> מתוך <Num>{p.target}</Num>
                    </>
                  ) : m.visibility === 'left' ? (
                    'עזב את האתגר'
                  ) : (
                    'לא משתף כרגע'
                  )}
                </span>
              </div>
              {m.visibility === 'visible' ? <Bar value={m.days ?? 0} max={p.target} color={(m.days ?? 0) >= p.target ? ds.limeDeep : ds.brand} label={`${m.name}: ${m.days ?? 0} מתוך ${p.target}`} /> : null}
              {m.isMe && local > confirmed ? (
                <span className="text-[12px] text-ink-muted" data-testid="together-pending">
                  נשמר במכשיר: <Num>{local}</Num> {local === 1 ? 'יום' : 'ימים'}. יעודכן כאן אחרי סנכרון.
                </span>
              ) : null}
              {m.cheersReceived > 0 ? <CheersPill count={m.cheersReceived} mine={m.isMe} word={word} /> : null}
              {!m.isMe && m.visibility === 'visible' && p.state === 'active' ? (
                <Button variant="secondary" size="sm" icon="heart" disabled={busy || offline || m.cheeredToday} onClick={() => void cheer(m)} aria-label={`${word} ל${m.name}`}>
                  {m.cheeredToday ? `שלחת ${word} היום` : word}
                </Button>
              ) : null}
            </div>
          ))}
          <p className="text-[12px] leading-5 text-ink-muted">
            {def.one} = יום שבו נרשם "{def.recordWord}" אחד לפחות. פתיחה וקריאה לא נרשמות. {group ? 'הדירוג לפי מספר הימים; אותו מספר – אותו מקום.' : 'מי שצבר יותר ימים – ראשון; אותו מספר – שוויון.'}
            {p.closesOn ? ` האתגר נסגר יום אחרי היום האחרון (${fmt(p.closesOn)}).` : ''}
          </p>
        </Surface>

        {p.state === 'active' ? (
          <div className="flex flex-col gap-2">
            <Button onClick={goTo} icon="book">
              {def.go}
            </Button>
            <Button variant="ghost" icon="reset" disabled={busy} onClick={() => void run(() => loadProgress(view.id))}>
              רענון ההתקדמות
            </Button>
          </div>
        ) : null}
        {p.state === 'finished' && others.some((m) => m.visibility === 'visible') ? (
          <Button
            icon="plus"
            disabled={busy || offline}
            onClick={() =>
              void run(async () => {
                const res = await r.together.rematch(view.id);
                if ('code' in res) setView({ kind: 'invite', code: res.code, expiresAt: res.expiresAt, purpose: 'in-app', friendName: partner?.name, definition: p.definition });
                else {
                  setNotice(`נשלחו הזמנות ל-${res.invited} ${res.invited === 1 ? 'משתתף' : 'משתתפים'}`);
                  setView({ kind: 'challenge', id: res.challengeId });
                  await loadMine();
                }
              })
            }
            data-testid="together-rematch"
          >
            {group ? 'סיבוב נוסף עם הקבוצה' : `סיבוב נוסף עם ${partner?.name ?? 'החבר'}`}
          </Button>
        ) : null}
        {p.state !== 'finished' ? (
          <div className="flex flex-row flex-wrap gap-2">
            <Button variant="danger" size="sm" disabled={offline} onClick={() => setConfirm({ kind: 'leave' })}>
              עזיבת האתגר
            </Button>
            {others
              .filter((m) => m.visibility !== 'left')
              .map((m) => (
                <Button key={m.userId} variant="danger" size="sm" disabled={offline} onClick={() => setConfirm({ kind: 'block', userId: m.userId, name: m.name })}>
                  {group ? `חסימת ${m.name}` : 'חסימה'}
                </Button>
              ))}
          </div>
        ) : null}
        <ConfirmDialog
          open={confirm?.kind === 'leave'}
          title="לעזוב את האתגר?"
          message={
            group && p.createdByMe && p.state === 'pending'
              ? 'הקבוצה עוד לא התחילה, ולכן היא תבוטל לכולם. הרישומים שלך נשארים אצלך.'
              : 'ההתקדמות שלך לא תוצג יותר לשאר המשתתפים, ולא תוכל לחזור לאתגר הזה. הרישומים שלך נשארים אצלך.'
          }
          confirmLabel="עזיבה"
          cancelLabel="ביטול"
          destructive
          onConfirm={() =>
            void run(async () => {
              await r.together.leave(view.id);
              setConfirm(null);
              setView({ kind: 'hub' });
              await loadMine();
            })
          }
          onClose={() => setConfirm(null)}
        />
        <ConfirmDialog
          open={confirm?.kind === 'block'}
          title={`לחסום את ${confirm?.name ?? 'החבר'}?`}
          message="לא תראו זה את ההתקדמות של זה, לא תוכלו לשלוח יישר כוח ולא להזמין זה את זה. אפשר לבטל חסימה בלשונית החברים."
          confirmLabel="חסימה"
          cancelLabel="ביטול"
          destructive
          onConfirm={() =>
            void run(async () => {
              if (confirm?.userId) await r.together.block(confirm.userId);
              setConfirm(null);
              await loadProgress(view.id);
              await loadFriends();
            })
          }
          onClose={() => setConfirm(null)}
        />
      </>,
    );
  }

  /* ------------------------------ an invitation was created ------------------------------ */
  if (view.kind === 'invite') {
    // No numbers in the message besides the code itself, so a paste finds the code at once.
    const idef = defOf(view.definition);
    const text =
      view.purpose === 'friend'
        ? `הזמנה להיות חברים ב"לומדים יחד" במצוות+. הקוד: ${view.code}`
        : view.definition === TEHILLIM_DEFINITION
          ? `הזמנה ל"תהילים יחד" במצוות+ – חמישה ימי תהילים בתוך שבוע${view.purpose === 'group' ? ', בקבוצה' : ''}. הקוד: ${view.code}`
          : `הזמנה ל"לומדים יחד" במצוות+ – שלושה ימי לימוד בתוך שבוע${view.purpose === 'group' ? ', בקבוצה' : ''}. הקוד: ${view.code}`;
    const intro =
      view.purpose === 'friend'
        ? 'שולחים את הקוד לחבר. אחרי שיאשר, תוכלו להזמין זה את זה לאתגר מתוך האפליקציה ולתת יישר כוח.'
        : view.purpose === 'in-app'
          ? `ההזמנה מחכה ל${view.friendName ?? 'חבר'} בתוך האפליקציה – אין צורך לשלוח קוד. אפשר לשלוח גם את הקוד:`
          : view.purpose === 'group'
            ? 'קוד לעוד משתתף אחד בקבוצה. כל קוד מצרף אדם אחד.'
            : 'שולחים לחבר את הקוד. רק מי שמקבל אותו יכול להצטרף.';
    return page(
      <Surface className="p-5 flex flex-col gap-3 items-stretch">
        <span className="text-[14px] text-ink-muted" data-testid="together-invite-intro">
          {intro}
        </span>
        <span className="text-center text-[32px] font-extrabold tracking-[0.25em] text-brand num" data-testid="together-code" dir="ltr">
          {view.code}
        </span>
        <span className="text-[13px] text-ink-muted text-center">בתוקף עד {new Date(view.expiresAt).toLocaleDateString('he-IL')} · לשימוש אחד</span>
        <Button
          icon="share"
          onClick={() =>
            void (async () => {
              const res = await shareText(view.purpose === 'friend' ? 'הזמנה להיות חברים' : `הזמנה ל"${idef.title}"`, text);
              if (res === 'shared') setNotice('נפתח שיתוף');
              else if (res === 'copied') setNotice('ההודעה הועתקה');
              else if (res === 'unavailable') setError('אין במכשיר אפשרות שיתוף. אפשר להעתיק את הקוד.');
            })()
          }
        >
          שליחת הקוד לחבר
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon="copy"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(view.code)
              .then(() => setNotice('הקוד הועתק'))
              .catch(() => setError('לא ניתן להעתיק. אפשר להקליד את הקוד.'))
          }
        >
          העתקת הקוד בלבד
        </Button>
        {view.back ? (
          <Button variant="ghost" size="sm" onClick={() => setView({ kind: 'challenge', id: view.back! })}>
            חזרה לקבוצה
          </Button>
        ) : null}
      </Surface>,
      view.purpose === 'friend' ? 'הוספת חבר' : 'הזמנת חבר',
    );
  }

  /* ------------------------------ a new challenge: what, and with whom ------------------------------ */
  if (view.kind === 'new')
    return page(
      <NewChallengeView
        friends={friends?.friends ?? []}
        preselect={view.friendId}
        busy={busy || offline}
        onCreate={(definition, mode, ids) =>
          void run(async () => {
            if (mode === 'group') {
              const g = await r.together.createGroup(definition, tz, ids);
              setNotice(g.invited ? `נשלחו הזמנות ל-${g.invited} ${g.invited === 1 ? 'חבר' : 'חברים'}` : 'הקבוצה נוצרה. אפשר להזמין בקוד.');
              setView({ kind: 'challenge', id: g.challengeId });
            } else if (ids[0]) {
              const inv = await r.together.inviteFriend(ids[0], tz, definition);
              const name = friends?.friends.find((f) => f.userId === ids[0])?.name;
              setView({ kind: 'invite', code: inv.code, expiresAt: inv.expiresAt, purpose: 'in-app', friendName: name, definition });
            } else {
              const inv = await r.together.createInvite(tz, definition);
              setView({ kind: 'invite', code: inv.code, expiresAt: inv.expiresAt, purpose: 'challenge', definition });
            }
            await loadMine();
          })
        }
      />,
      'אתגר חדש',
    );

  /* ------------------------------ entering a code / the terms ------------------------------ */
  if (view.kind === 'code')
    return page(
      <CodeView
        busy={busy || offline}
        onPreview={(code) =>
          void run(async () => {
            const pv = await r.together.preview(code);
            if (pv.state === 'blocked_by_me') return setError('הקוד הזה שייך למי שחסמת. אפשר לבטל את החסימה בלשונית "חברים", ואז להשתמש בקוד.');
            if (pv.state !== 'ok') return setError('הקוד לא תקף: אולי כבר נוצל, פג תוקפו או שנכתב אחרת.');
            if (pv.kind === 'friend') {
              if (pv.alreadyFriends) {
                setNotice(`את/ה ו${pv.inviter} כבר חברים`);
                setTab('friends');
                return setView({ kind: 'hub' });
              }
              return setView({ kind: 'friend-preview', code, preview: pv });
            }
            setView({ kind: 'preview', code, preview: pv });
          })
        }
      />,
      'קיבלתי קוד',
    );
  if (view.kind === 'preview')
    return page(
      <TermsView
        preview={view.preview}
        busy={busy || offline}
        onJoin={() =>
          void run(async () => {
            const res = await r.together.join(view.code, true);
            if (res.state !== 'joined') return setError('לא ניתן להצטרף עם הקוד הזה.');
            setNotice('הצטרפת לאתגר. בהצלחה!');
            setView({ kind: 'challenge', id: res.challengeId });
          })
        }
      />,
      'לפני ההצטרפות',
    );
  if (view.kind === 'friend-preview')
    return page(
      <FriendTermsView
        preview={view.preview}
        busy={busy || offline}
        onAccept={(share) =>
          void run(async () => {
            const res = await r.together.acceptFriend(view.code, share);
            if (res.state !== 'friends') return setError('לא ניתן להשתמש בקוד הזה.');
            setNotice(`את/ה ו${res.friend} חברים עכשיו`);
            setTab('friends');
            setView({ kind: 'hub' });
            await loadFriends();
          })
        }
      />,
      'הזמנה להיות חברים',
    );

  /* ------------------------------ hub ------------------------------ */
  const challenges = (mine?.challenges ?? []).filter((c) => c.state !== 'cancelled');
  const completed = challenges.filter((c) => c.met).length;
  const rank = togetherRank(completed);
  const friendList = friends?.friends ?? [];
  const giveKudos = (item: FriendLearning, friend: Friend) =>
    run(async () => {
      const requestId = pendingKudos.current.get(item.eventId) ?? newRequestId();
      pendingKudos.current.set(item.eventId, requestId); // a retry after a network error is the same one
      const res = await r.together.kudos(item.eventId, requestId);
      pendingKudos.current.delete(item.eventId);
      setNotice(res === 'ok' || res === 'duplicate' ? `שלחת ${word} ל${friend.name} על ${learningTitle(item.action, item.track)}` : res === 'already' ? `כבר שלחת ${word} על הלימוד הזה` : 'אי אפשר לשלוח כרגע');
      await loadFriends();
    });
  const dayLabel = (d: string) => (d === todayKey ? 'היום' : d === addDays(todayKey, -1) ? 'אתמול' : fmt(d));

  return page(
    <>
      <div role="tablist" aria-label="לומדים יחד" className="grid grid-cols-2 gap-1 rounded-full bg-track p-1">
        {(
          [
            ['challenges', 'אתגרים'],
            ['friends', friendList.length ? `חברים (${friendList.length})` : 'חברים'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`min-h-[44px] rounded-full text-[15px] font-extrabold ${tab === k ? 'bg-surface text-brand ds-shadow' : 'text-ink-muted'}`}
            data-testid={`together-tab-${k}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'challenges' ? (
        <>
          {mine?.invitations.length ? (
            <Surface className="p-4 flex flex-col gap-2" aria-label="הזמנות שמחכות לך">
              <SectionTitle title="הזמנות שמחכות לך" />
              {mine.invitations.map((i) => (
                <div key={i.code} className="flex flex-row items-center gap-3" data-testid="together-invitation">
                  <span className="flex-1 text-[15px] text-ink">
                    <span className="font-extrabold">{i.inviter}</span> {i.friend ? 'מזמין אותך' : 'מזמין לסיבוב נוסף'} ל"{defOf(i.definition).title}"{i.group ? ' בקבוצה' : ''}
                  </span>
                  <Button
                    size="sm"
                    disabled={busy || offline}
                    onClick={() =>
                      void run(async () => {
                        const pv = await r.together.preview(i.code);
                        if (pv.state === 'ok' && pv.kind === 'challenge') setView({ kind: 'preview', code: i.code, preview: pv });
                        else setError('ההזמנה כבר לא בתוקף.');
                      })
                    }
                  >
                    לפרטים
                  </Button>
                </div>
              ))}
            </Surface>
          ) : null}

          {rank ? (
            <Surface className="p-4 flex flex-row items-center gap-3 shadow-none" data-testid="together-rank">
              <IconBadge name="trophy" tone="lime" />
              <span className="flex-1 flex flex-col">
                <span className="text-[16px] font-extrabold text-ink">{rank}</span>
                <span className="text-[13px] text-ink-muted">
                  השלמת <Num>{completed}</Num> {completed === 1 ? 'אתגר' : 'אתגרים'} יחד
                </span>
              </span>
            </Surface>
          ) : null}

          {challenges.length ? (
            <section className="flex flex-col gap-3" aria-label="האתגרים שלי">
              {challenges.map((c) => (
                <ChallengeCard
                  key={c.id}
                  c={c}
                  onOpen={() =>
                    c.state === 'pending' && c.invite && !c.group
                      ? setView({ kind: 'invite', code: c.invite.code, expiresAt: c.invite.expiresAt, purpose: 'challenge', definition: c.definition })
                      : setView({ kind: 'challenge', id: c.id })
                  }
                />
              ))}
            </section>
          ) : (
            <Surface tone="brand" className="p-4 flex flex-col gap-1 rounded-[var(--radius-hero)]">
              <span className="text-[12px] font-bold text-on-brand-muted">עוד אין אתגר</span>
              <span className="text-[18px] font-extrabold">מזמינים חבר או קבוצה לשבוע יחד</span>
              <span className="text-[13px] text-on-brand-muted">לומדים יחד: 3 ימי לימוד בתוך 7. תהילים יחד: 5 ימי תהילים בתוך 7. עד 6 משתתפים.</span>
            </Surface>
          )}

          <div className="flex flex-col gap-2">
            <Button icon="plus" disabled={busy || offline} onClick={() => setView({ kind: 'new' })} data-testid="together-new">
              אתגר חדש
            </Button>
            <Button variant="secondary" disabled={offline} onClick={() => setView({ kind: 'code' })}>
              קיבלתי קוד
            </Button>
          </div>
        </>
      ) : (
        <>
          <Surface className="p-4 flex flex-col gap-2" aria-label="מה החברים רואים">
            <label className="min-h-[48px] flex flex-row items-center gap-3">
              <span className="flex-1 flex flex-col">
                <span className="text-[15px] font-extrabold text-ink">החברים שלי רואים מה למדתי</span>
                <span className="text-[13px] text-ink-muted leading-5">רק שם הלימוד והיום. בלי שעה, בלי הערות ובלי פעולות אחרות.</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="w-6 h-6 accent-[#1E4F96]"
                checked={Boolean(friends?.me.shareLearning)}
                disabled={busy || offline}
                onChange={(e) => {
                  const on = e.target.checked;
                  void run(async () => {
                    await r.together.setShareLearning(on);
                    setNotice(on ? 'החברים יראו מה למדת ויוכלו לתת לך ' + word : 'החברים לא יראו יותר מה למדת');
                    await loadFriends();
                  });
                }}
                data-testid="together-share-learning"
              />
            </label>
          </Surface>

          {friends?.me.shareLearning && friends.myLearning.length ? (
            <Surface className="p-4 flex flex-col gap-2" aria-label="הלימוד שלי השבוע">
              <SectionTitle title="הלימוד שלי השבוע" />
              {friends.myLearning.map((i) => (
                <div key={i.eventId} className="flex flex-row items-center gap-2 min-h-[44px] border-t border-line first:border-t-0">
                  <span className="flex-1 text-[15px] font-bold text-ink">
                    {learningTitle(i.action, i.track)} <span className="text-ink-muted font-normal text-[13px]">· {dayLabel(i.date)}</span>
                  </span>
                  {i.kudos > 0 ? <CheersPill count={i.kudos} mine word={word} /> : null}
                </div>
              ))}
            </Surface>
          ) : null}

          {friendList.length ? (
            <section className="flex flex-col gap-3" aria-label="החברים שלי">
              {friendList.map((f) => (
                <Surface key={f.userId} className="p-4 flex flex-col gap-2" data-testid="together-friend">
                  <div className="flex flex-row items-center gap-3">
                    <span className="w-10 h-10 rounded-full bg-brand-soft text-brand font-extrabold flex items-center justify-center shrink-0" aria-hidden="true">
                      {f.name.slice(0, 1)}
                    </span>
                    <span className="flex-1 flex flex-col">
                      <span className="text-[16px] font-extrabold text-ink">{f.name}</span>
                      <span className="text-[12px] text-ink-muted">
                        {f.sharesLearning ? (f.learning.length ? `השבוע: ${new Set(f.learning.map((l) => l.date)).size} ימי לימוד` : 'עוד לא נרשם לימוד השבוע') : 'הלימוד לא משותף'}
                      </span>
                    </span>
                  </div>
                  {f.learning.slice(0, 5).map((i) => (
                    <div key={i.eventId} className="flex flex-row items-center gap-2 min-h-[48px] border-t border-line">
                      <span className="flex-1 text-[15px] text-ink">
                        {learningTitle(i.action, i.track)} <span className="text-ink-muted text-[13px]">· {dayLabel(i.date)}</span>
                      </span>
                      {i.kudos > 0 ? <span className="text-[12px] text-ink-muted num">{i.kudos}♥</span> : null}
                      <Button
                        size="sm"
                        variant={i.kudosFromMe ? 'ghost' : 'secondary'}
                        icon="heart"
                        disabled={busy || offline || i.kudosFromMe}
                        onClick={() => void giveKudos(i, f)}
                        aria-label={`${word} ל${f.name} על ${learningTitle(i.action, i.track)}`}
                        data-testid="together-kudos"
                      >
                        {i.kudosFromMe ? 'נשלח' : word}
                      </Button>
                    </div>
                  ))}
                  <div className="flex flex-row flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      icon="community"
                      disabled={busy || offline}
                      onClick={() => setView({ kind: 'new', friendId: f.userId })}
                      data-testid="together-invite-friend"
                    >
                      הזמנה לאתגר
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy || offline} onClick={() => setConfirm({ kind: 'remove', userId: f.userId, name: f.name })}>
                      הסרה
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy || offline} onClick={() => setConfirm({ kind: 'block-friend', userId: f.userId, name: f.name })}>
                      חסימה
                    </Button>
                  </div>
                </Surface>
              ))}
            </section>
          ) : (
            <Surface tone="brand" className="p-4 flex flex-col gap-1 rounded-[var(--radius-hero)]">
              <span className="text-[12px] font-bold text-on-brand-muted">עוד אין חברים</span>
              <span className="text-[18px] font-extrabold">חברים רואים זה את הלימוד של זה ונותנים {word}</span>
              <span className="text-[13px] text-on-brand-muted">שולחים קוד פעם אחת. מאז מזמינים זה את זה לאתגר מתוך האפליקציה, בלי קוד.</span>
            </Surface>
          )}

          <div className="flex flex-col gap-2">
            <Button
              icon="plus"
              disabled={busy || offline}
              onClick={() =>
                void run(async () => {
                  const inv = await r.together.createFriendInvite();
                  setView({ kind: 'invite', code: inv.code, expiresAt: inv.expiresAt, purpose: 'friend' });
                })
              }
              data-testid="together-add-friend"
            >
              הוספת חבר
            </Button>
            <Button variant="secondary" disabled={offline} onClick={() => setView({ kind: 'code' })}>
              קיבלתי קוד
            </Button>
          </div>

          {blocks.length ? (
            <Surface className="p-4 flex flex-col gap-2" aria-label="חסומים">
              <SectionTitle title="חסומים" />
              {blocks.map((b) => (
                <div key={b.userId} className="flex flex-row items-center gap-2 min-h-[44px]" data-testid="together-blocked">
                  <span className="flex-1 text-[15px] text-ink">{b.name}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || offline}
                    onClick={() =>
                      void run(async () => {
                        await r.together.unblock(b.userId);
                        setNotice(`החסימה של ${b.name} בוטלה. כדי להיות שוב חברים צריך הזמנה חדשה.`);
                        await loadFriends();
                      })
                    }
                  >
                    ביטול חסימה
                  </Button>
                </div>
              ))}
            </Surface>
          ) : null}
        </>
      )}

      <p className="text-[12px] leading-5 text-ink-muted">
        באתגר רואים רק את שם התצוגה שלך ({r.name || 'לא נבחר'}) ואת מספר הימים שנספרו (לימוד או תהילים, לפי האתגר). חברים רואים מה למדת רק אם בחרת בזה. שעות ופעולות אחרות – לא. שמירת הלשון, צדקה וביקור חולים לא יוצאים מהמכשיר.
      </p>
      <Button variant="ghost" size="sm" disabled={offline} onClick={() => setConfirm({ kind: 'stop' })}>
        הפסקת השיתוף
      </Button>
      <ConfirmDialog
        open={confirm?.kind === 'stop'}
        title="להפסיק את השיתוף?"
        message="החברים והשותפים לאתגרים לא יראו יותר את ההתקדמות שלך, ואי אפשר יהיה לשלוח או לקבל יישר כוח. הגיבוי נשאר כפי שהוא."
        confirmLabel="הפסקה"
        cancelLabel="ביטול"
        destructive
        onConfirm={() =>
          void run(async () => {
            await r.api.setConsent({ cloudBackup: r.consent.cloudBackup, social: false });
            setConfirm(null);
            setBoot({ ...r, consent: { ...r.consent, social: false } });
          })
        }
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm?.kind === 'remove'}
        title={`להסיר את ${confirm?.name ?? 'החבר'} מהחברים?`}
        message="לא תראו יותר זה את הלימוד של זה. אתגרים קיימים לא משתנים. אפשר להיות שוב חברים עם קוד חדש."
        confirmLabel="הסרה"
        cancelLabel="ביטול"
        destructive
        onConfirm={() =>
          void run(async () => {
            if (confirm?.userId) await r.together.removeFriend(confirm.userId);
            setConfirm(null);
            await loadFriends();
          })
        }
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm?.kind === 'block-friend'}
        title={`לחסום את ${confirm?.name ?? 'החבר'}?`}
        message="החברות מסתיימת, לא תראו זה את זה ולא תוכלו להזמין זה את זה. אפשר לבטל חסימה כאן, בלשונית החברים."
        confirmLabel="חסימה"
        cancelLabel="ביטול"
        destructive
        onConfirm={() =>
          void run(async () => {
            if (confirm?.userId) await r.together.block(confirm.userId);
            setConfirm(null);
            await loadFriends();
            await loadMine();
          })
        }
        onClose={() => setConfirm(null)}
      />
    </>,
  );
}

function ChallengeCard({ c, onOpen }: { c: MyChallenge; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="text-right rounded-[var(--radius-card)] bg-surface border border-line p-4 min-h-[64px] flex flex-row items-center gap-3" data-testid="together-card">
      <IconBadge name={c.state === 'finished' ? 'trophy' : 'community'} tone={c.state === 'finished' ? 'lime' : 'brand'} />
      <span className="flex-1 flex flex-col">
        <span className="text-[15px] font-extrabold text-ink">
          {defOf(c.definition).title}
          {c.group ? ` · קבוצה של ${c.members ?? 1}` : ''}: {c.target} {defOf(c.definition).days} בתוך {c.days} ימים
        </span>
        <span className="text-[13px] text-ink-muted">
          {c.state === 'pending'
            ? c.group
              ? c.createdByMe
                ? 'ממתין · אפשר להתחיל כשיש לפחות שניים'
                : 'ממתין שהקבוצה תתחיל'
              : 'ממתין שהחבר יצטרף · הקוד אצלך'
            : c.state === 'finished'
              ? c.met
                ? 'הסתיים · הגעת ליעד'
                : 'הסתיים · לתוצאה'
              : `פעיל · ${fmt(c.startDate)}–${fmt(c.endDate)}`}
        </span>
      </span>
    </button>
  );
}

/** "קיבלת 2 שכוייח" – big and lime for me, quieter for the partner (owner's request: make it stand out). */
function CheersPill({ count, mine, word }: { count: number; mine: boolean; word: string }) {
  return mine ? (
    <span className="self-start inline-flex flex-row items-center gap-1.5 rounded-full bg-lime text-ink px-3.5 min-h-[34px] text-[15px] font-black" data-testid="together-cheers-received">
      <AppIcon name="heart" size={16} color={ds.ink} strokeWidth={2.6} />
      קיבלת <Num>{count}</Num> {word}
    </span>
  ) : (
    <span className="self-start inline-flex flex-row items-center gap-1.5 rounded-full bg-brand-soft text-brand px-3 min-h-[30px] text-[13px] font-extrabold">
      <AppIcon name="heart" size={14} color={ds.brand} strokeWidth={2.4} />
      <Num>{count}</Num> {word}
    </span>
  );
}

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayIndex = (start: string | null, today: string) => (start ? Math.max(1, Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000) + 1) : 0);
/** Partial progress in words – also before the goal. */
export function partialText(days: number, target: number, definition: string = DEFINITION): string {
  const d = defOf(definition);
  if (days >= target) return `השלמת ${target} ${d.days} – כל הכבוד!`;
  if (days === 0) return `עוד לא נספר ${d.one}. אפשר להתחיל היום.`;
  const left = target - days;
  return `${days === 1 ? `${d.one} אחד` : `${days} ${d.days}`} מתוך ${target} – ${left === 1 ? 'עוד יום אחד' : `עוד ${left} ימים`}`;
}

/** A new challenge: which one (learning / tehillim), and with whom (one friend or a code, or a group of up to 6). */
function NewChallengeView({
  friends,
  preselect,
  busy,
  onCreate,
}: {
  friends: Friend[];
  preselect?: string;
  busy: boolean;
  onCreate: (definition: Definition, mode: 'pair' | 'group', friendIds: string[]) => void;
}) {
  const [definition, setDefinition] = useState<Definition>(DEFINITION);
  const [mode, setMode] = useState<'pair' | 'group'>('pair');
  const [picked, setPicked] = useState<string[]>(preselect ? [preselect] : []);
  const max = GROUP_MAX - 1;
  const toggle = (id: string) =>
    setPicked((cur) => (mode === 'pair' ? (cur[0] === id ? [] : [id]) : cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= max ? cur : [...cur, id]));
  const option = (on: boolean) =>
    `min-h-[48px] rounded-[14px] border px-3 text-right flex flex-col justify-center ${on ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`;
  const d = DEFINITIONS[definition];
  return (
    <Surface className="p-5 flex flex-col gap-4" aria-label="אתגר חדש">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-[16px] font-extrabold text-ink mb-1">איזה אתגר?</legend>
        {(Object.keys(DEFINITIONS) as Definition[]).map((k) => (
          <button key={k} type="button" aria-pressed={definition === k} className={option(definition === k)} onClick={() => setDefinition(k)} data-testid={`together-def-${k}`}>
            <span className="text-[15px] font-extrabold text-ink">{DEFINITIONS[k].title}</span>
            <span className="text-[13px] text-ink-muted">{k === TEHILLIM_DEFINITION ? '5 ימי תהילים בתוך 7 ימים' : '3 ימי לימוד בתוך 7 ימים'}</span>
          </button>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-[16px] font-extrabold text-ink mb-1">עם מי?</legend>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-track p-1" role="tablist" aria-label="עם מי">
          {(
            [
              ['pair', 'חבר אחד'],
              ['group', `קבוצה (עד ${GROUP_MAX})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={mode === k}
              onClick={() => (setMode(k), setPicked((cur) => (k === 'pair' ? cur.slice(0, 1) : cur)))}
              className={`min-h-[44px] rounded-full text-[15px] font-extrabold ${mode === k ? 'bg-surface text-brand ds-shadow' : 'text-ink-muted'}`}
              data-testid={`together-mode-${k}`}
            >
              {label}
            </button>
          ))}
        </div>
        {friends.length ? (
          <div className="flex flex-col gap-1.5" data-testid="together-pick-friends">
            {friends.map((f) => {
              const on = picked.includes(f.userId);
              return (
                <button key={f.userId} type="button" aria-pressed={on} className={option(on)} onClick={() => toggle(f.userId)} data-testid="together-pick-friend">
                  <span className="text-[15px] font-bold text-ink">
                    {on ? '✓ ' : ''}
                    {f.name}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        <span className="text-[13px] text-ink-muted leading-5">
          {mode === 'pair'
            ? picked.length
              ? 'ההזמנה תחכה לחבר בתוך האפליקציה. האתגר מתחיל כשהוא מצטרף.'
              : 'בלי לבחור חבר – יתקבל קוד לשליחה. האתגר מתחיל כשהחבר מצטרף.'
            : `בוחרים עד ${max} חברים, ואפשר להוסיף גם בקוד. הקבוצה מתחילה כשלוחצים "התחלה עכשיו" (לפחות שניים), או מעצמה כשהיא מלאה.`}
        </span>
      </fieldset>
      <p className="text-[12px] leading-5 text-ink-muted">
        {d.one} = יום שבו נרשם "{d.recordWord}" אחד לפחות. משתפים רק את שם התצוגה ואת מספר הימים – לא רישומים, לא שעות ולא פעולות אחרות.
      </p>
      <Button disabled={busy} onClick={() => onCreate(definition, mode, picked)} data-testid="together-new-create">
        {mode === 'group' ? 'יצירת הקבוצה' : picked.length ? 'שליחת ההזמנה' : 'יצירת קוד הזמנה'}
      </Button>
    </Surface>
  );
}

/* ------------------------------ consent ------------------------------ */
function ConsentView({ boot, busy, run, onDone, onBack }: { boot: Extract<Boot, { state: 'ready' }>; busy: boolean; run: (fn: () => Promise<void>) => Promise<void>; onDone: (b: Boot) => void; onBack: () => void }) {
  const [name, setName] = useState(boot.name);
  const [history, setHistory] = useState(false);
  const backupOff = !boot.consent.cloudBackup;
  return (
    <Surface className="p-5 flex flex-col gap-4" aria-label="מה משתפים">
      <div className="flex flex-col gap-1">
        <h2 className="text-[18px] font-extrabold text-ink">מה החבר יראה</h2>
        <ul className="list-disc pr-5 text-[14px] leading-6 text-ink">
          <li>שם התצוגה שתבחר</li>
          <li>שאתה משתתף באתגר</li>
          <li>כמה ימי לימוד צברת באתגר</li>
        </ul>
      </div>
      <div className="flex flex-col gap-1">
        <h2 className="text-[16px] font-extrabold text-ink">מה לא יוצג</h2>
        <p className="text-[14px] leading-6 text-ink">הרישומים עצמם, שעות, תפילות, ברכות וכל פעולה אחרת. שמירת הלשון, צדקה וביקור חולים לא יוצאים מהמכשיר בכלל. חברים יראו מה למדת רק אם תבחר בזה בנפרד.</p>
      </div>
      {backupOff ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-[16px] font-extrabold text-ink mb-1">גיבוי לחשבון</legend>
          <p className="text-[14px] leading-6 text-ink">כדי שימי הלימוד ייספרו, הרישומים צריכים להגיע לשרת. זה מפעיל גיבוי של הרישומים שאינם פרטיים.</p>
          <label className="min-h-[44px] flex flex-row items-center gap-2 text-[15px]">
            <input type="radio" name="scope" checked={!history} onChange={() => setHistory(false)} /> רק מעכשיו (מומלץ) – מה שנרשם עד היום נשאר במכשיר
          </label>
          <label className="min-h-[44px] flex flex-row items-center gap-2 text-[15px]">
            <input type="radio" name="scope" checked={history} onChange={() => setHistory(true)} /> גם ההיסטוריה הקודמת
          </label>
        </fieldset>
      ) : null}
      <label className="flex flex-col gap-1 text-[15px] font-bold text-ink">
        שם תצוגה
        <input
          value={name}
          maxLength={30}
          onChange={(e) => setName(e.target.value)}
          placeholder="למשל: דניאל"
          className="min-h-[48px] rounded-[14px] border border-line px-3 text-[16px] font-normal"
          data-testid="together-name"
        />
      </label>
      <p className="text-[12px] leading-5 text-ink-muted">אפשר להפסיק את השיתוף, לעזוב אתגר או לחסום חבר בכל רגע.</p>
      <Button
        disabled={busy || name.trim().length === 0}
        onClick={() =>
          void run(async () => {
            // One server transaction (review R1): name, backup, sharing and "only from now".
            await boot.together.enableSocialBackup(name, backupOff && !history);
            onDone({ ...boot, consent: { cloudBackup: true, social: true }, name: name.trim() });
          })
        }
      >
        מסכים ומשתתף
      </Button>
      <Button variant="ghost" onClick={onBack}>
        לא עכשיו
      </Button>
    </Surface>
  );
}

/** One box for every code – a challenge or a friend. A pasted message works: the code is found in it. */
function CodeView({ busy, onPreview }: { busy: boolean; onPreview: (code: string) => void }) {
  const [raw, setRaw] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const code = extractCode(raw);
  const found = raw.trim().length > 8 && isCodeShape(code);
  return (
    <Surface className="p-5 flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-[15px] font-bold text-ink">
        הקוד שקיבלת
        <input
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          inputMode="text"
          autoCapitalize="characters"
          dir="ltr"
          placeholder="ABCD2345"
          className="min-h-[52px] rounded-[14px] border border-line px-3 text-[22px] tracking-[0.2em] text-center num"
          data-testid="together-code-input"
        />
      </label>
      {found ? (
        <span className="text-[14px] text-ink" data-testid="together-code-found">
          זוהה הקוד: <bdi className="font-extrabold num" dir="ltr">{code}</bdi>
        </span>
      ) : null}
      <span className="text-[13px] text-ink-muted">אפשר להדביק את כל ההודעה שקיבלת – הקוד יימצא בתוכה.</span>
      <Button
        variant="ghost"
        size="sm"
        icon="copy"
        onClick={() =>
          void navigator.clipboard
            ?.readText()
            .then((t) => (setRaw(t), setHint(null)))
            .catch(() => setHint('לא ניתן לקרוא את ההעתקה. אפשר להדביק בלחיצה ארוכה על השדה.'))
        }
      >
        הדבקה
      </Button>
      {hint ? <span className="text-[13px] text-ink-muted">{hint}</span> : null}
      <Button disabled={busy || !isCodeShape(code)} onClick={() => onPreview(code)}>
        המשך
      </Button>
    </Surface>
  );
}

function TermsView({ preview, busy, onJoin }: { preview: ChallengePreview; busy: boolean; onJoin: () => void }) {
  const [agree, setAgree] = useState(false);
  const d = defOf(preview.definition);
  return (
    <Surface className="p-5 flex flex-col gap-3" aria-label="תנאי האתגר">
      <span className="text-[14px] text-ink-muted">
        <span className="font-extrabold text-ink">{preview.inviter}</span> מזמין אותך ל"{d.title}"{preview.group ? ' בקבוצה' : ''}
      </span>
      <h2 className="text-[19px] font-extrabold text-ink">
        {preview.target} {d.days} בתוך {preview.days} ימים
      </h2>
      <ul className="list-disc pr-5 text-[14px] leading-6 text-ink" data-testid="together-terms">
        <li>
          <span className="font-bold">המדד:</span> {d.one} = יום שבו רשמת "{d.recordWord}" לפחות פעם אחת. פתיחה וקריאה לא נספרות.
        </li>
        <li>
          <span className="font-bold">התקופה:</span> {preview.days} ימים, {preview.group ? 'מהיום שבו הקבוצה מתחילה' : 'מהיום שבו מצטרפים'}. שבת וחג לא נספרים כחסרים; מה שנרשם אחריהם בתוך התקופה נספר.
        </li>
        <li>
          <span className="font-bold">ההשוואה:</span>{' '}
          {preview.group
            ? `כל המשתתפים (עד ${preview.maxMembers ?? GROUP_MAX}) רואים כמה ${d.days} כל אחד צבר. הדירוג לפי מספר הימים; אותו מספר – אותו מקום.`
            : `שניכם רואים כמה ${d.days} כל אחד צבר. מי שצבר יותר – ראשון; אותו מספר – שוויון.`}
        </li>
        <li>
          <span className="font-bold">מה משותף:</span> שם התצוגה ומספר ה{d.days} בלבד.
        </li>
      </ul>
      <label className="min-h-[44px] flex flex-row items-center gap-2 text-[15px] font-bold text-ink">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="together-agree" /> קראתי ואני מצטרף/ת
      </label>
      <Button disabled={busy || !agree} onClick={onJoin}>
        הצטרפות לאתגר
      </Button>
    </Surface>
  );
}

/** Becoming friends: an explicit yes, and a separate, explicit choice about sharing what one learns. */
function FriendTermsView({ preview, busy, onAccept }: { preview: FriendPreview; busy: boolean; onAccept: (shareLearning: boolean) => void }) {
  const [share, setShare] = useState<boolean | null>(null);
  return (
    <Surface className="p-5 flex flex-col gap-3" aria-label="הזמנה להיות חברים">
      <span className="text-[14px] text-ink-muted">
        <span className="font-extrabold text-ink">{preview.inviter}</span> מזמין אותך להיות חברים ב"לומדים יחד"
      </span>
      <ul className="list-disc pr-5 text-[14px] leading-6 text-ink" data-testid="together-friend-terms">
        <li>תוכלו להזמין זה את זה לאתגר מתוך האפליקציה, בלי קוד.</li>
        <li>כל אחד רואה את שם התצוגה של השני.</li>
        <li>אפשר להסיר חבר או לחסום אותו בכל רגע.</li>
      </ul>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-[16px] font-extrabold text-ink mb-1">האם החברים יראו מה למדת?</legend>
        <label className="min-h-[44px] flex flex-row items-center gap-2 text-[15px]">
          <input type="radio" name="share" checked={share === true} onChange={() => setShare(true)} data-testid="together-share-yes" /> כן – שם הלימוד והיום (בלי שעה ובלי הערות), ואפשר יהיה לתת לי יישר כוח
        </label>
        <label className="min-h-[44px] flex flex-row items-center gap-2 text-[15px]">
          <input type="radio" name="share" checked={share === false} onChange={() => setShare(false)} data-testid="together-share-no" /> לא – רק שאנחנו חברים
        </label>
      </fieldset>
      <Button disabled={busy || share === null} onClick={() => onAccept(Boolean(share))} data-testid="together-accept-friend">
        אישור חברות
      </Button>
    </Surface>
  );
}
