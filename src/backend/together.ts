import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityLog } from '../types';
import { deviceOffline, errorCode } from './account';
import { SyncError } from '../sync/engine';

/**
 * "לומדים יחד" – the first private learning challenge between two people (main decision doc §4).
 * Thin, typed calls to the server functions in supabase/migrations/20261128000002_learning_together.sql.
 * The server computes every number from the backed-up events; the app never sends a count.
 */
export const DEFINITION = 'learn-3-of-7' as const;
/** "תהילים יחד" (02.12.2026): 5 tehillim days within 7 (supabase/migrations/20261205000001_group_challenges.sql). */
export const TEHILLIM_DEFINITION = 'tehillim-5-of-7' as const;
export type Definition = typeof DEFINITION | typeof TEHILLIM_DEFINITION;
/** Learning actions that make a learning day (same set as the server and achievements A10/A11). */
export const LEARNING_ACTIONS = ['torahStudy', 'dailyTorah', 'learningTrack', 'mitzvahStudy'] as const;
/** The words of each challenge, in one place (the server holds the rule; these only say it). */
export const DEFINITIONS: Record<Definition, { title: string; days: string; one: string; actions: readonly string[]; recordWord: string; go: string }> = {
  'learn-3-of-7': { title: 'לומדים יחד', days: 'ימי לימוד', one: 'יום לימוד', actions: LEARNING_ACTIONS, recordWord: 'למדתי', go: 'ללימוד היום' },
  'tehillim-5-of-7': { title: 'תהילים יחד', days: 'ימי תהילים', one: 'יום תהילים', actions: ['tehillim'], recordWord: 'אמרתי תהילים', go: 'לתהילים' },
};
export const defOf = (d: string | undefined) => DEFINITIONS[(d as Definition) in DEFINITIONS ? (d as Definition) : DEFINITION];
/** A group challenge holds up to 6 people: the creator and up to 5 more. */
export const GROUP_MAX = 6;

export type Invite = { code: string; challengeId: string; expiresAt: string };
export type ChallengePreview = { state: 'ok'; kind: 'challenge'; inviter: string; definition: Definition; target: number; days: number; expiresAt: string; group?: boolean; maxMembers?: number; members?: number };
export type FriendPreview = { state: 'ok'; kind: 'friend'; inviter: string; expiresAt: string; alreadyFriends: boolean };
/** Any code typed or pasted: a challenge or a friend invitation (one code space). */
export type Preview = ChallengePreview | FriendPreview | { state: 'invalid' } | { state: 'blocked_by_me' };
export type JoinResult = { state: 'joined'; challengeId: string } | { state: 'invalid' } | { state: 'terms_required' };
export type ChallengeState = 'pending' | 'active' | 'finished' | 'cancelled';
export type MyChallenge = {
  id: string;
  definition: Definition;
  state: ChallengeState;
  startDate: string | null;
  endDate: string | null;
  target: number;
  days: number;
  createdByMe: boolean;
  invite: { code: string; expiresAt: string } | null;
  /** A finished challenge: whether I reached the goal (null while it runs). */
  met?: boolean | null;
  group?: boolean;
  maxMembers?: number;
  members?: number;
  /** A pending group I created: friends invited who did not answer yet (names only). */
  pendingInvitees?: string[] | null;
};
export type Mine = {
  challenges: MyChallenge[];
  invitations: Array<{ code: string; inviter: string; expiresAt: string; friend?: boolean; definition?: Definition; group?: boolean }>;
};
export type Member = {
  userId: string;
  isMe: boolean;
  name: string;
  visibility: 'visible' | 'hidden' | 'left';
  days: number | null;
  cheersReceived: number;
  cheeredToday: boolean;
};
export type Progress =
  | { state: 'unavailable' }
  | {
      state: ChallengeState;
      definition: Definition;
      target: number;
      days: number;
      startDate: string | null;
      endDate: string | null;
      today: string;
      closesOn: string | null;
      members: Member[];
      group?: boolean;
      maxMembers?: number;
      createdByMe?: boolean;
      /** place: 1 + the visible members with more days; of: me + the visible members. */
      result: { outcome: 'first' | 'tie' | 'second' | 'alone'; met: boolean; place?: number; of?: number } | null;
    };
export type GroupCreated = { challengeId: string; invited: number };
export type CheerResult = 'ok' | 'duplicate' | 'already_today' | 'unavailable';

/** A code as typed or pasted: letters and digits only, upper case (the server does the same). */
export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const isCodeShape = (code: string) => /^[A-HJ-NP-Z2-9]{8}$/.test(code);
/**
 * The code inside whatever was pasted – the whole invitation message included ("…3 ימי לימוד בתוך 7
 * ימים. הקוד: 32KTR6GA"): the last 8-character word in the code alphabet wins. Without one, what
 * was typed is normalized as before (the test of 28.11: pasting the message gave "3732KTR6").
 */
export function extractCode(raw: string): string {
  const words = raw.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  const codes = words.filter((w) => isCodeShape(w));
  if (codes.length) return codes[codes.length - 1]!;
  const joined = raw.toUpperCase().replace(/[\s-]/g, '');
  const inside = joined.match(/[A-HJ-NP-Z2-9]{8}(?![A-Z0-9])/g);
  return inside?.length ? inside[inside.length - 1]! : normalizeCode(raw);
}

/* ------------------------------ friends ------------------------------ */
export type FriendLearning = { eventId: string; date: string; action: string; track: string | null; kudos: number; kudosFromMe?: boolean };
export type Friend = { userId: string; name: string; since: string; sharesLearning: boolean; learning: FriendLearning[] };
export type Friends = { me: { shareLearning: boolean; social: boolean }; friends: Friend[]; myLearning: FriendLearning[] };
export type CheerItem = { kind: 'challenge' | 'learning'; id: string; from: string; at: string; seen: boolean; day: string; action?: string; track?: string | null };
export type Blocked = { userId: string; name: string; since: string };
export type KudosResult = 'ok' | 'duplicate' | 'already' | 'unavailable';
export type FriendAccept = { state: 'friends'; friend: string } | { state: 'invalid' } | { state: 'terms_required' };

const TRACK_TITLES: Record<string, string> = {
  dailyHalacha: 'הלכה יומית',
  chofetzchaim: 'חפץ חיים יומי',
  psalms: 'תהילים יומי',
  rambam1: 'רמב״ם יומי',
  mishnayomi: 'משנה יומית',
  dafyomi: 'דף יומי',
  nachyomi: 'נ״ך יומי',
};
const ACTION_TITLES: Record<string, string> = { torahStudy: 'לימוד תורה', dailyTorah: 'דבר תורה יומי', learningTrack: 'לימוד יומי', mitzvahStudy: 'לימוד מצווה' };
/** What a friend sees: the name of the learning only – from fixed lists, never a note or a time. */
export const learningTitle = (action?: string, track?: string | null) => (track && TRACK_TITLES[track]) || (action && ACTION_TITLES[action]) || 'לימוד';

/** The cheer in the user's own tradition: "שכוייח" in nusach Ashkenaz, "יישר כוח" otherwise. */
export const cheerWord = (nusach: string | undefined) => (nusach === 'ashkenaz' ? 'שכוייח' : 'יישר כוח');

/**
 * This device's own learning days in the challenge window, from the local entries – shown next to the
 * server's confirmed number, so "saved here, not yet counted" is visible instead of a silent gap.
 */
export function localLearningDays(
  logs: Pick<ActivityLog, 'actionKey' | 'dateKey'>[],
  startDate: string | null,
  endDate: string | null,
  today: string,
  definition: string = DEFINITION,
): number {
  if (!startDate) return 0;
  const actions = defOf(definition).actions;
  const last = endDate && endDate < today ? endDate : today;
  const days = new Set<string>();
  for (const l of logs) if (l.actionKey && actions.includes(l.actionKey) && l.dateKey >= startDate && l.dateKey <= last) days.add(l.dateKey);
  return days.size;
}

/** "טבלת הצדיקים": participation days among friends who joined (supabase/migrations/20261204000001_leaderboard.sql). */
export type LeaderboardPeriod = 'week' | 'month' | 'all';
export type LeaderboardRow = { rank: number; name: string; days: number; me: boolean };
export type Leaderboard =
  | { state: 'not_joined' }
  | { state: 'ok'; period: LeaderboardPeriod; from: string; to: string; today: boolean; rows: LeaderboardRow[] };

export function togetherApi(sb: SupabaseClient) {
  const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new SyncError(errorCode(error), error.message);
    return data as T;
  };
  return {
    createInvite: (tz: string, definition: Definition = DEFINITION) => rpc<Invite>('create_challenge_invite', { p_definition: definition, p_tz: tz }),
    /** A challenge invitation that waits for a friend inside the app – nothing to type or send. */
    inviteFriend: (friendId: string, tz: string, definition: Definition = DEFINITION) =>
      rpc<Invite>('create_challenge_invite', { p_definition: definition, p_tz: tz, p_invitee: friendId }),
    /** A group (up to 6): personal invitations for the chosen friends; it starts when its creator says so. */
    createGroup: (definition: Definition, tz: string, friendIds: string[]) =>
      rpc<GroupCreated>('create_group_challenge', { p_definition: definition, p_tz: tz, p_invitees: friendIds.slice(0, GROUP_MAX - 1) }),
    /** One more invitation to my pending group: for a friend, or (no friend) a code to send. */
    addGroupInvite: (challengeId: string, friendId?: string) => rpc<Invite>('add_group_invite', { p_challenge: challengeId, p_invitee: friendId ?? null }),
    startGroup: (challengeId: string) => rpc<{ state: 'started' | 'needs_members'; startDate?: string }>('start_group_challenge', { p_challenge: challengeId }),
    preview: (code: string) => rpc<Preview>('preview_invite', { p_code: normalizeCode(code) }),
    join: (code: string, acceptTerms: boolean) => rpc<JoinResult>('join_challenge_invite', { p_code: normalizeCode(code), p_accept_terms: acceptTerms }),
    mine: () => rpc<Mine>('my_together'),
    progress: (challengeId: string) => rpc<Progress>('together_progress', { p_challenge: challengeId }),
    /** A retry must reuse the same requestId: the server counts one cheer per request. */
    cheer: (challengeId: string, to: string, requestId: string) => rpc<CheerResult>('cheer_together', { p_challenge: challengeId, p_to: to, p_request: requestId }),
    leave: (challengeId: string) => rpc<void>('leave_together', { p_challenge: challengeId }),
    /** A pair: an Invite for the same partner. A group: { challengeId, invited } for every member still in it. */
    rematch: (challengeId: string) => rpc<Invite | GroupCreated>('rematch_together', { p_challenge: challengeId }),
    block: (userId: string) => rpc<void>('block_user', { p_user: userId }),
    unblock: (userId: string) => rpc<void>('unblock_user', { p_user: userId }),
    blocks: () => rpc<Blocked[]>('my_blocks'),
    createFriendInvite: () => rpc<{ code: string; expiresAt: string }>('create_friend_invite'),
    acceptFriend: (code: string, shareLearning: boolean) =>
      rpc<FriendAccept>('accept_friend_invite', { p_code: normalizeCode(code), p_accept: true, p_share_learning: shareLearning }),
    setShareLearning: (share: boolean) => rpc<boolean>('set_share_learning', { p_share: share }),
    friends: () => rpc<Friends>('my_friends'),
    removeFriend: (userId: string) => rpc<void>('remove_friend', { p_user: userId }),
    /** A retry must reuse the same requestId: one kudos per request, once per entry per friend. */
    kudos: (eventId: string, requestId: string) => rpc<KudosResult>('give_learning_kudos', { p_event: eventId, p_request: requestId }),
    cheers: (unseenOnly = true) => rpc<CheerItem[]>('my_cheers', { p_unseen_only: unseenOnly }),
    /** Only the cheers that were shown (review R2): one that arrived meanwhile is celebrated next. */
    markCheersSeen: (ids: string[]) => rpc<number>('mark_cheers_seen', { p_ids: ids }),
    /**
     * Display name, backup and sharing in one server transaction, with "only from now" (review R1):
     * no sync can upload the earlier history between the consent and the floor.
     */
    enableSocialBackup: (name: string, fromNow: boolean) =>
      rpc<{ floorSet: boolean; historyOnServer: boolean }>('enable_social_backup', { p_display_name: name.trim().slice(0, 30), p_from_now: fromNow }),
    /** Join or leave the צדיקים table (leaving deletes its days on the server). */
    setLeaderboard: (join: boolean) => rpc<{ joined: boolean }>('set_leaderboard', { p_join: join }),
    /** "השתתפתי היום" – only today, by the user's city date; false undoes it. */
    markParticipation: (on: boolean, tz: string) => rpc<{ day: string; participated: boolean }>('mark_participation', { p_on: on, p_tz: tz }),
    leaderboard: (period: LeaderboardPeriod, tz: string) => rpc<Leaderboard>('leaderboard', { p_period: period, p_tz: tz }),
    /** Backup "only from now" when it is turned on for the challenge (no earlier history uploaded). */
    backupFromNow: () => rpc<unknown>('backup_from_now'),
    async displayName(): Promise<string> {
      if (deviceOffline()) throw new SyncError('offline', 'offline');
      const { data } = await sb.from('profiles').select('display_name').maybeSingle();
      return (data as { display_name?: string } | null)?.display_name ?? '';
    },
    async setDisplayName(name: string): Promise<void> {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) throw new SyncError('not_authenticated', 'not_authenticated');
      const { error } = await sb.from('profiles').update({ display_name: name.trim().slice(0, 30) }).eq('user_id', u.user.id);
      if (error) throw new SyncError(errorCode(error), error.message);
    },
  };
}
export type TogetherApi = ReturnType<typeof togetherApi>;
