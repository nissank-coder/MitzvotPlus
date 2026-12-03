import React, { useCallback, useEffect, useState } from 'react';
import { accountApi } from '../backend/account';
import { supabaseClient } from '../backend/supabase';
import { defOf, Mine, MyChallenge, Progress, togetherApi } from '../backend/together';
import { readSnapshot, writeSnapshot } from '../backend/togetherCache';
import { outcomeText } from '../screens/TogetherScreen';
import { useAppStore } from '../store/AppStore';
import type { TogetherTarget } from '../types';
import { Button, IconBadge, Meter, Num, Surface } from './ds';

/**
 * "לומדים יחד" on the home screen (review of 02.12.2026, §3): one card, before the long lists, with
 * the one item that matters now and a tap that opens exactly that item. Nothing is read from the
 * server before the user agreed to share (the card then only invites); offline it shows the last
 * state this device saw, marked as such, and offers no server action as if it worked.
 */
export type TogetherLead =
  | { kind: 'invitation'; code: string; inviter: string; friend: boolean; definition?: string; group?: boolean }
  | { kind: 'active'; challenge: MyChallenge }
  | { kind: 'waiting'; challenge: MyChallenge }
  | { kind: 'finished'; challenge: MyChallenge }
  | { kind: 'none' };

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The leading item, by a fixed rule: an invitation that waits for an answer; else the running
 * challenge that ends first; else a challenge that ended in the last 3 days (its result); else my own
 * invitation that waits for the friend; else nothing. `others` counts what the card does not show.
 */
export function leadTogether(mine: Mine | null, todayKey: string): { lead: TogetherLead; others: number } {
  if (!mine) return { lead: { kind: 'none' }, others: 0 };
  const open = mine.challenges.filter((c) => c.state !== 'cancelled');
  const total = mine.invitations.length + open.length;
  const inv = mine.invitations[0];
  if (inv) return { lead: { kind: 'invitation', code: inv.code, inviter: inv.inviter, friend: Boolean(inv.friend), definition: inv.definition, group: inv.group }, others: total - 1 };
  const active = open.filter((c) => c.state === 'active').sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)))[0];
  if (active) return { lead: { kind: 'active', challenge: active }, others: total - 1 };
  const recent = open
    .filter((c) => c.state === 'finished' && c.endDate && c.endDate >= addDays(todayKey, -4))
    .sort((a, b) => String(b.endDate).localeCompare(String(a.endDate)))[0];
  if (recent) return { lead: { kind: 'finished', challenge: recent }, others: total - 1 };
  const waiting = open.find((c) => c.state === 'pending');
  if (waiting) return { lead: { kind: 'waiting', challenge: waiting }, others: total - 1 };
  return { lead: { kind: 'none' }, others: total };
}

type Phase = { state: 'loading' } | { state: 'invite' } | { state: 'ready'; userId: string };

export default function TogetherHomeCard({ onOpen }: { onOpen: (target: TogetherTarget) => void }) {
  const { space, derived } = useAppStore();
  const [phase, setPhase] = useState<Phase>({ state: 'loading' });
  const [mine, setMine] = useState<Mine | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [staleSince, setStaleSince] = useState<number | null>(null);
  const [hasFriends, setHasFriends] = useState(false);

  const load = useCallback(async () => {
    try {
      const sb = await supabaseClient();
      const api = accountApi(sb);
      const u = await api.currentUser();
      if (!u || space !== `user:${u.id}`) return setPhase({ state: 'invite' });
      const consent = await api.consent().catch(() => null);
      if (!consent?.social || !consent.cloudBackup) return setPhase({ state: 'invite' });
      setPhase({ state: 'ready', userId: u.id });
      const snap = readSnapshot(u.id);
      if (snap?.mine) setMine(snap.mine);
      setHasFriends(Boolean(snap?.friends?.friends.length));
      const together = togetherApi(sb);
      try {
        const m = await together.mine();
        setMine(m);
        writeSnapshot(u.id, { mine: m });
        setStaleSince(null);
        const { lead } = leadTogether(m, derived.todayKey);
        const id = lead.kind === 'active' || lead.kind === 'finished' ? lead.challenge.id : null;
        if (id) {
          const p = await together.progress(id);
          setProgress(p);
          writeSnapshot(u.id, { progress: { [id]: p } });
        }
      } catch {
        setStaleSince(snap?.savedAt ?? Date.now());
        const { lead } = leadTogether(snap?.mine ?? null, derived.todayKey);
        const id = lead.kind === 'active' || lead.kind === 'finished' ? lead.challenge.id : null;
        if (id && snap?.progress?.[id]) setProgress(snap.progress[id]!);
      }
    } catch {
      setPhase({ state: 'invite' });
    }
  }, [space, derived.todayKey]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    const again = () => document.visibilityState !== 'hidden' && void load();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('online', again);
    };
  }, [load]);

  if (phase.state === 'loading') return null;
  const shell = (children: React.ReactNode, others = 0) => (
    <Surface as="section" aria-label="חברים ואתגרים" className="p-4 flex flex-col gap-3 shadow-none border border-line" data-testid="home-together">
      <div className="flex flex-row items-center gap-2.5">
        <IconBadge name="community" size={36} />
        <span className="flex-1 text-[15px] font-extrabold text-ink">חברים ואתגרים</span>
        {others > 0 ? (
          <button type="button" onClick={() => onOpen({ kind: 'hub' })} className="min-h-[44px] px-2 text-[13px] font-bold text-brand" data-testid="home-together-all">
            עוד {others} · הכול
          </button>
        ) : null}
      </div>
      {staleSince ? (
        <span className="text-[12px] font-bold text-amber-ink" data-testid="home-together-stale">
          לא מעודכן · המצב האחרון מ-{new Date(staleSince).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
        </span>
      ) : null}
      {children}
    </Surface>
  );

  if (phase.state === 'invite')
    return shell(
      <>
        <span className="text-[14px] leading-6 text-ink">אתגר לימוד פרטי עם חבר: שלושה ימי לימוד בשבוע, ושניכם רואים את ההתקדמות.</span>
        <Button variant="secondary" size="sm" className="self-start" onClick={() => onOpen({ kind: 'hub' })} data-testid="home-together-start">
          להתחיל
        </Button>
      </>,
    );

  const { lead, others } = leadTogether(mine, derived.todayKey);
  const offline = staleSince !== null;
  if (lead.kind === 'invitation')
    return shell(
      <>
        <span className="text-[15px] text-ink">
          <span className="font-extrabold">{lead.inviter}</span> מזמין אותך ל"{defOf(lead.definition).title}"{lead.group ? ' בקבוצה' : ''}
        </span>
        <Button size="sm" className="self-start" disabled={offline} onClick={() => onOpen({ kind: 'invitation', code: lead.code })} data-testid="home-together-open">
          לפרטי ההזמנה
        </Button>
      </>,
      others,
    );
  if (lead.kind === 'active' || lead.kind === 'finished') {
    const p = progress && progress.state !== 'unavailable' ? progress : null;
    const me = p?.members.find((m) => m.isMe);
    const partner = p?.members.find((m) => !m.isMe);
    const def = defOf(lead.challenge.definition);
    const group = Boolean(lead.challenge.group);
    // A group: me and the two leading members (the full list is one tap away).
    const shown = p
      ? [me, ...p.members.filter((m) => !m.isMe && m.visibility !== 'left').sort((a, b) => (b.days ?? -1) - (a.days ?? -1)).slice(0, group ? 2 : 1)]
      : [];
    const left = lead.challenge.endDate ? Math.max(0, Math.round((Date.parse(lead.challenge.endDate) - Date.parse(derived.todayKey)) / 86_400_000) + 1) : 0;
    return shell(
      <>
        {lead.kind === 'finished' ? (
          <span className="text-[15px] font-extrabold text-ink">{p ? outcomeText(p.result, me?.days ?? 0, partner?.name, lead.challenge.definition) : 'האתגר הסתיים'}</span>
        ) : (
          <span className="text-[13px] text-ink-muted">
            {def.title} · {group ? `קבוצה של ${lead.challenge.members ?? p?.members.length ?? 2}` : partner ? `עם ${partner.name}` : ''} · {lead.challenge.target} {def.days} בתוך {lead.challenge.days} · {left === 0 ? 'היום האחרון' : left === 1 ? 'נותר יום אחד' : `נותרו ${left} ימים`}
          </span>
        )}
        {p
          ? shown.filter(Boolean).map((m) => (
              <div key={m!.userId} className="flex flex-col gap-1">
                <span className="flex flex-row justify-between text-[14px] text-ink">
                  <span className="font-bold">{m!.isMe ? 'את/ה' : m!.name}</span>
                  <span>{m!.visibility === 'visible' ? <><Num>{m!.days ?? 0}</Num> מתוך <Num>{p.target}</Num></> : m!.visibility === 'left' ? 'עזב' : 'לא משתף'}</span>
                </span>
                {m!.visibility === 'visible' ? <Meter value={m!.days ?? 0} max={p.target} thin label={`${m!.isMe ? 'את/ה' : m!.name}: ${m!.days ?? 0} מתוך ${p.target}`} /> : null}
              </div>
            ))
          : null}
        <Button size="sm" variant={lead.kind === 'finished' ? 'primary' : 'secondary'} className="self-start" onClick={() => onOpen({ kind: 'challenge', id: lead.challenge.id })} data-testid="home-together-open">
          {lead.kind === 'finished' ? 'לתוצאה ולסיבוב נוסף' : 'לאתגר'}
        </Button>
      </>,
      others,
    );
  }
  if (lead.kind === 'waiting')
    return shell(
      <>
        <span className="text-[14px] text-ink">
          {lead.challenge.group ? `הקבוצה ב"${defOf(lead.challenge.definition).title}" מחכה למשתתפים.` : 'ההזמנה שלך מחכה שהחבר יצטרף.'}
        </span>
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          onClick={() => onOpen(lead.challenge.group ? { kind: 'challenge', id: lead.challenge.id } : { kind: 'hub' })}
          data-testid="home-together-open"
        >
          {lead.challenge.group ? 'לקבוצה' : 'לקוד ההזמנה'}
        </Button>
      </>,
      others,
    );
  return shell(
    <>
      <span className="text-[14px] text-ink">עוד אין אתגר פעיל. {hasFriends ? 'אפשר להזמין חבר מהרשימה, בלי קוד.' : 'לימוד או תהילים, עם חבר או בקבוצה.'}</span>
      <Button size="sm" variant="secondary" className="self-start" disabled={offline} onClick={() => onOpen({ kind: 'hub', tab: hasFriends ? 'friends' : 'challenges' })} data-testid="home-together-open">
        {hasFriends ? 'אתגר עם חבר' : 'הזמנת חבר'}
      </Button>
    </>,
    others,
  );
}

