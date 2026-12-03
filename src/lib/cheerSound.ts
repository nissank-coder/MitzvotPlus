import cheerSound from '../assets/sounds/cheer.mp3';

/**
 * The owner's recording of "שכוייח" (src/assets/sounds/cheer.mp3) and the one sound setting. Shared by
 * a friend's cheer (social builds) and a domain goal reached (every build), so the production bundle
 * gets the sound without the social code.
 */
export const CHEER_SOUND: string = import.meta.env.VITE_CHEER_SOUND || cheerSound;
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
/** Plays the recording once; a browser that refuses to play stays silent. */
export function playCheer() {
  try {
    const audio = new Audio(CHEER_SOUND);
    audio.volume = 0.9;
    void audio.play().catch(() => undefined);
  } catch {
    /* no audio here */
  }
}
/** A short success vibration (native haptics when present). */
export async function cheerHaptic() {
  try {
    const { Haptics, NotificationType } = await import('@capacitor/haptics');
    await Haptics.notification({ type: NotificationType.Success });
  } catch {
    navigator.vibrate?.([30, 60, 90]);
  }
}
