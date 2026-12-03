/**
 * The roller's icons (owner's request, 03.12.2026): a richer set drawn for the wheel – shaded, with a
 * soft shadow – so a domain reads at a glance. Habits without one keep their illustration.
 */
import books from '../assets/roller/books.svg';
import brachot from '../assets/roller/brachot.svg';
import bread from '../assets/roller/bread.svg';
import chesed from '../assets/roller/chesed.svg';
import gratitude from '../assets/roller/gratitude.svg';
import hanukkiah from '../assets/roller/hanukkiah.svg';
import homeHeart from '../assets/roller/home-heart.svg';
import lashon from '../assets/roller/lashon.svg';
import personal from '../assets/roller/personal.svg';
import prayer from '../assets/roller/prayer.svg';
import study from '../assets/roller/study.svg';
import tefillin from '../assets/roller/tefillin.svg';
import tehillim from '../assets/roller/tehillim.svg';
import tzedakah from '../assets/roller/tzedakah.svg';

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
