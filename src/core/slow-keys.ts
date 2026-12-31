import { askedAt, type Tempo } from './expression.ts';
import type { Marking } from './marking.ts';
import { median } from './median.ts';
import type { ScoreGroup } from './score.ts';
import { ENOUGH_TIMES } from './scores.ts';

/**
 * How it went with one key that was asked for: the milliseconds it took to get to it from the beat before, or null if there
 * is no saying. If it was missed, or another was played for it, there is nothing but the key.
 */
export type Press = [midi: number, ms?: number | null];
/**
 * One moment at which something was to be struck: 2 in Read mode, 1 where a phrase begins in Speed mode, or else 0, and then
 * every key that was asked for.
 */
export type Step = [where: 0 | 1 | 2, ...presses: Press[]];

/** What came of one key over a number of tests. */
export interface KeySpeed {
  midi: number;
  /** How often it was asked for, and how often it was played right. */
  asked: number;
  right: number;
  /** How much longer it takes than other notes do, as a share of the usual time. Below zero for a quick one. */
  slower: number;
  /** What it costs each time it comes up, in notes that could have been played instead. */
  cost: number;
}

/** A pause of more than this many beats has little to do with the note after it. */
const LONGEST = 4;
/** Every key starts out with this many uneventful notes, so that one slip on a rare key doesn't put it at the top. */
const PRIOR = 10;
/** A beat is compared with others like it if there are this many of them. */
const ENOUGH_ALIKE = 8;

/**
 * What to remember of a test in order to find out later which keys take the longest. Speed mode asks for a crotchet every
 * time. In Read mode the `tempo` says how long to wait for each note, and the times kept are those of a crotchet, had the
 * player been as late on that.
 */
export function stepsOf(groups: readonly ScoreGroup[], { marks, times, struck }: Pick<Marking, 'marks' | 'times' | 'struck'>, tempo?: readonly Tempo[]): Step[] {
  const due = groups.map(({ onset }) => (tempo ? askedAt(tempo, onset) : onset));
  const steps: { step: Step; beats: number }[] = [];
  let before: { group: number; time: number } | null = null;
  groups.forEach(({ onset, first, keys }, g) => {
    const at = keys.map((_, k) => (marks[g]![k] === 'hit' ? (struck[g]![k] ?? times[g]!) : null));
    // The clock starts with the first notes, so there is no saying how long those took.
    if (before) {
      const { group, time } = before;
      // Nor how long it took after a rest in Speed mode, since nobody knows whether that was kept, or to a note that was
      // played before the last one, which happens if the player has gone back in between.
      const rested = groups.slice(group + 1, g + 1).some((x) => x.rest);
      const took = (t: number | null) => (t == null || rested || (tempo && t < time) ? null : Math.round((Math.max(0, t - time) * 1000) / (due[g]! - due[group]!)));
      steps.push({ step: [tempo ? 2 : first ? 1 : 0, ...keys.map(({ midi }, k): Press => (marks[g]![k] === 'hit' ? [midi, took(at[k]!)] : [midi]))], beats: onset - groups[group]!.onset });
    }
    const known = at.filter((t) => t != null);
    if (known.length) before = { group: g, time: Math.max(...known) };
  });
  if (!tempo) return steps.map(({ step }) => step);
  // A hair late is a large part of a quaver and a small one of a crotchet.
  const usual = median(steps.flatMap(({ step: [, ...presses] }) => presses.flatMap(([, ms]) => (ms == null ? [] : [ms]))));
  return steps.map(({ step: [where, ...presses], beats }) => [where, ...presses.map(([midi, ms]): Press => (ms === undefined ? [midi] : [midi, ms === null ? null : Math.round(usual + Math.min(1, beats) * (ms - usual))]))]);
}

/**
 * Which keys hold a player up, the worst first. Every wait is compared with the usual one in the same test, and with others
 * in the same situation, because any phrase takes a moment to begin and any chord longer to read than a single note. A note
 * that wasn't played right costs a whole beat: the time went by and nothing came of it.
 */
export function keySpeeds(tests: readonly (readonly Step[])[]): KeySpeed[] {
  const waits: { midi: number; kind: string; wait: number | null; right: boolean }[] = [];
  for (const steps of tests) {
    const usual = median(steps.flatMap(([, ...presses]) => presses.flatMap(([, ms]) => (ms == null ? [] : [ms]))));
    for (const [first, ...presses] of steps) {
      for (const [midi, ms] of presses) waits.push({ midi, kind: `${first}/${Math.min(3, presses.length)}`, wait: ms == null || !usual ? null : Math.min(LONGEST, ms / usual), right: ms !== undefined });
    }
  }
  const alike = Map.groupBy(waits.filter((w) => w.wait != null), (w) => w.kind);
  const expected = new Map([...alike].map(([kind, all]) => [kind, all.length < ENOUGH_ALIKE ? 1 : median(all.map((w) => w.wait!))]));

  return [...Map.groupBy(waits, (w) => w.midi)]
    .map(([midi, all]) => {
      const late = all.flatMap(({ wait, kind }) => (wait == null ? [] : [wait - expected.get(kind)!]));
      const right = all.filter((w) => w.right).length;
      const sum = late.reduce((a, b) => a + b, 0);
      return { midi, asked: all.length, right, slower: late.length ? sum / late.length : 0, cost: (sum + all.length - right) / (all.length + PRIOR) };
    })
    .sort((a, b) => b.cost - a.cost);
}

/** The latest tests are the ones that count, so that a key that gets better drops off the list. */
export const LATEST_TESTS = 30;
/** It takes this many tests to name the slowest keys, and this many notes to say that a key is slow. */
export const ENOUGH_TESTS = 5;
const ENOUGH_NOTES = 4;

/** What to judge a key by: the time it costs, or how often it is right. */
export type Measure = 'speed' | 'accuracy';

/** How bad a key is by either measure, or null if it has come up too seldom to tell. Zero is fine. */
export function badness({ asked, right, cost }: KeySpeed, by: Measure): number | null {
  if (by === 'speed') return asked < ENOUGH_NOTES ? null : cost;
  return asked < ENOUGH_TIMES ? null : 1 - right / asked;
}

/** The worst keys first, and those that came up too seldom to tell at the end. */
export function ranked(keys: readonly KeySpeed[], by: Measure): KeySpeed[] {
  const order = (k: KeySpeed) => badness(k, by) ?? -Infinity;
  return keys.toSorted((a, b) => order(b) - order(a) || b.asked - a.asked);
}

/** The few worst keys in a player's latest tests, or none while there is too little to go by. */
export function worstKeys(tests: readonly (readonly Step[])[], by: Measure, count = 3): KeySpeed[] {
  if (by === 'speed' && tests.length < ENOUGH_TESTS) return [];
  return ranked(keySpeeds(tests.slice(-LATEST_TESTS)), by).filter((k) => (badness(k, by) ?? 0) > 0).slice(0, count);
}
