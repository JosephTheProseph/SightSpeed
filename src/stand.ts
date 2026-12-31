import { aBarBack, groupsOf, type Excerpt, type ExcerptInfo } from './core/excerpt.ts';
import { inNeed, intervalsIn, type Interval } from './core/intervals.ts';
import { nextUp } from './core/order.ts';
import type { ScoreGroup } from './core/score.ts';
import type { Mode } from './core/scores.ts';
import { speedTest } from './core/speed-test.ts';
import { library, openExcerpt, openPhrases } from './library.ts';
import { pastIntervals, seenExcerpts } from './store.ts';

/** What is on the music stand: something to play in either mode. */
export interface Sheet {
  mode: Mode;
  level: number;
  title: string;
  about: string;
  /** Where the music came from. */
  credit: string;
  mei: string;
  groups: ScoreGroup[];
  intervals: Interval[];
  /** How far the marker may go back from each group. */
  back: number[];
  /** Null for random phrases. */
  excerpt: Excerpt | null;
}

/** Finds something new to play. `after` is what was on the stand before. */
export async function nextSheet(mode: Mode, level: number, after: Sheet | null): Promise<Sheet> {
  return mode === 'speed' ? randomPhrases(level) : openSheet(nextUp(library, level, after?.excerpt ?? null, seenExcerpts()));
}

/** Puts an excerpt on the stand as it is in the library. */
export async function openSheet({ id }: ExcerptInfo): Promise<Sheet> {
  const excerpt = await openExcerpt(id);
  const { level, title, composer, part, keys, source, mei } = excerpt;
  const groups = groupsOf(excerpt);
  return { mode: 'read', level, title, about: [composer, part, count(keys)].filter(Boolean).join(', '), credit: source, mei, groups, intervals: intervalsIn(mei, groups), back: aBarBack(groups, excerpt.bars), excerpt };
}

async function randomPhrases(level: number): Promise<Sheet> {
  const { mei, groups, keys, from } = speedTest(await openPhrases(level), level, inNeed(pastIntervals()));
  const composers = [...new Set(from.map((f) => surname(f.composer)))];
  const pieces = [...new Set(from.map((f) => `${f.title} (${f.composer})`))];
  return {
    mode: 'speed',
    level,
    title: 'Random phrases',
    about: `From ${and(composers)}, ${count(keys)}`,
    credit: `Phrases from ${and(pieces)}. Public domain transcriptions from PDMX.`,
    mei,
    groups,
    intervals: intervalsIn(mei, groups),
    // In Speed mode there is no going back.
    back: groups.map((_, i) => i),
    excerpt: null,
  };
}

/** "Strauss" for Johann Strauss II. */
const surname = (composer: string) => (/Traditional|Anonymous/.test(composer) ? 'old tunes' : /(\S+)(?: [IVX]+)?$/.exec(composer)![1]!);
const count = (keys: number) => `${keys}\u00a0notes`;
const and = (list: readonly string[]) => (list.length < 2 ? list.join() : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
