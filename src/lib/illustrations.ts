/**
 * The illustrations of the "מצוות פלוס" redesign (owner's Claude Design canvas, 02.12.2026): flat
 * 64×64 pictures with a soft shadow, one per habit, so a habit is recognised before its name is
 * read. From the owner's design package v2.1 (21 pictures); bread, book, books, home-heart, flower,
 * speech, flag and torah-scroll are earlier ones in the same style, for habits the package has no
 * picture for – replaceable 1:1.
 */
import badge from '../assets/illustrations/badge.svg';
import book from '../assets/illustrations/book.svg';
import brachot from '../assets/illustrations/brachot.svg';
import brachot100 from '../assets/illustrations/brachot100.svg';
import books from '../assets/illustrations/books.svg';
import bread from '../assets/illustrations/bread.svg';
import chesed from '../assets/illustrations/chesed.svg';
import flag from '../assets/illustrations/flag.svg';
import flower from '../assets/illustrations/flower.svg';
import hanukkiah from '../assets/illustrations/hanukkiah.svg';
import homeHeart from '../assets/illustrations/home-heart.svg';
import logo from '../assets/illustrations/logo.svg';
import medal from '../assets/illustrations/medal.svg';
import medalOff from '../assets/illustrations/medal-off.svg';
import moon from '../assets/illustrations/moon.svg';
import siddur from '../assets/illustrations/siddur.svg';
import speech from '../assets/illustrations/speech.svg';
import star from '../assets/illustrations/star.svg';
import sun from '../assets/illustrations/sun.svg';
import sunrise from '../assets/illustrations/sunrise.svg';
import parasha from '../assets/illustrations/parasha.svg';
import study from '../assets/illustrations/study.svg';
import tefila from '../assets/illustrations/tefila.svg';
import together from '../assets/illustrations/together.svg';
import lashon from '../assets/illustrations/lashon.svg';
import tefillin from '../assets/illustrations/tefillin.svg';
import tehillim from '../assets/illustrations/tehillim.svg';
import torahScroll from '../assets/illustrations/torah-scroll.svg';
import trophy from '../assets/illustrations/trophy.svg';
import tzedakah from '../assets/illustrations/tzedakah.svg';

export const ILL = { badge, book, books, brachot, brachot100, lashon, parasha, study, tefila, together, bread, chesed, flag, flower, hanukkiah, homeHeart, logo, medal, medalOff, moon, siddur, speech, star, sun, sunrise, tefillin, tehillim, torahScroll, trophy, tzedakah } as const;
export type IllustrationName = keyof typeof ILL;

/** The picture of a habit (by its id in src/lib/habits.ts); a habit without one shows the flag. */
const BY_HABIT: Record<string, IllustrationName> = {
  'blessings-20': 'brachot100',
  'blessings-50': 'brachot100',
  'birkat-hamazon': 'bread',
  'learn-daily': 'study',
  'learn-track': 'study',
  'mitzvah-study': 'books',
  tehillim: 'tehillim',
  'prayer-any': 'tefila',
  'three-prayers': 'tefila',
  shacharit: 'sunrise',
  mincha: 'sun',
  tefillin: 'tefillin',
  chesed: 'chesed',
  charity: 'tzedakah',
  parents: 'homeHeart',
  gratitude: 'flower',
  'speech-awareness': 'lashon',
  personal: 'flag',
};
export const habitIllustration = (id: string): string => ILL[BY_HABIT[id] ?? 'flag'];

/** The three prayers of the day, each with its time of day. */
export const PRAYER_ILLUSTRATION: Record<string, string> = { shacharit: ILL.sunrise, mincha: ILL.sun, arvit: ILL.moon };
