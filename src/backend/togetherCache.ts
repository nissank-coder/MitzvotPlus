import type { Blocked, Friends, Mine, Progress } from './together';

/**
 * The last state of "לומדים יחד" that the server confirmed, kept on the device per account, so the
 * screen still shows the challenge, the partner and the friends without a network (the test of
 * 28.11: in airplane mode the screen looked as if there were no challenge and offered to join anew).
 * Only what this account already saw on screen; deleted with the account's data on this device.
 */
export type TogetherSnapshot = {
  savedAt: number;
  name?: string;
  mine?: Mine;
  friends?: Friends;
  blocks?: Blocked[];
  progress?: Record<string, Progress>;
};

const KEY = (userId: string) => `mitzvot_together_v1:${userId}`;

export function readSnapshot(userId: string): TogetherSnapshot | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY(userId));
    const s = raw ? (JSON.parse(raw) as TogetherSnapshot) : null;
    return s && typeof s.savedAt === 'number' ? s : null;
  } catch {
    return null;
  }
}

/** Merges what was just read from the server into the snapshot (other parts stay as they were). */
export function writeSnapshot(userId: string, patch: Omit<Partial<TogetherSnapshot>, 'savedAt'>, now = Date.now()): TogetherSnapshot {
  const prev = readSnapshot(userId) ?? { savedAt: now };
  const next: TogetherSnapshot = {
    ...prev,
    ...patch,
    progress: patch.progress ? { ...(prev.progress ?? {}), ...patch.progress } : prev.progress,
    savedAt: now,
  };
  try {
    globalThis.localStorage?.setItem(KEY(userId), JSON.stringify(next));
  } catch {
    /* storage unavailable: nothing kept offline */
  }
  return next;
}

export function clearSnapshot(userId: string) {
  try {
    globalThis.localStorage?.removeItem(KEY(userId));
  } catch {
    /* nothing to clear */
  }
}
