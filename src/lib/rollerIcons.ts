/**
 * The roller's icons: the owner's own artwork (03.12.2026), trimmed and scaled to 256px WebP.
 * Habits without one keep their illustration.
 */
import books from '../assets/roller/books.webp';
import brachot from '../assets/roller/brachot.webp';
import bread from '../assets/roller/bread.webp';
import chesed from '../assets/roller/chesed.webp';
import gratitude from '../assets/roller/gratitude.webp';
import hanukkiah from '../assets/roller/hanukkiah.webp';
import homeHeart from '../assets/roller/home-heart.webp';
import lashon from '../assets/roller/lashon.webp';
import personal from '../assets/roller/personal.webp';
import prayer from '../assets/roller/prayer.webp';
import study from '../assets/roller/study.webp';
import tefillin from '../assets/roller/tefillin.webp';
import tehillim from '../assets/roller/tehillim.webp';
import tzedakah from '../assets/roller/tzedakah.webp';

export const ROLLER = { books, brachot, bread, chesed, gratitude, hanukkiah, homeHeart, lashon, personal, prayer, study, tefillin, tehillim, tzedakah } as const;

const BY_HABIT: Record<string, keyof typeof ROLLER> = {
  'blessings-20': 'brachot',
  'blessings-50': 'brachot',
  'birkat-hamazon': 'bread',
  'learn-daily': 'study',
  'learn-track': 'study',
  'mitzvah-study': 'books',
  tehillim: 'tehillim',
  'prayer-any': 'prayer',
  'three-prayers': 'prayer',
  shacharit: 'prayer',
  mincha: 'prayer',
  tefillin: 'tefillin',
  chesed: 'chesed',
  charity: 'tzedakah',
  parents: 'homeHeart',
  gratitude: 'gratitude',
  'speech-awareness': 'lashon',
  personal: 'personal',
};
export const rollerIcon = (id: string): string | undefined => (BY_HABIT[id] ? ROLLER[BY_HABIT[id]!] : undefined);
