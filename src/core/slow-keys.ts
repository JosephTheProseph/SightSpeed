import type { Marking } from './marking.ts';
import type { ScoreGroup } from './score.ts';

/**
 * How it went with one key that was asked for: the milliseconds it took to get to it from the beat before, or null if the
 * moment isn't known. If it was missed, or another was played for it, there is nothing but the key.
 */
export type Press = [midi: number, ms?: number | null];
/** One beat of a Speed test: 1 if a phrase begins there, or else 0, and then every key that was asked for. */
export type Step = [first: 0 | 1, ...presses: Press[]];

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

/** What to remember of a Speed test in order to find out later which keys take the longest. */
export function stepsOf(groups: readonly ScoreGroup[], { marks, times, struck }: Pick<Marking, 'marks' | 'times' | 'struck'>): Step[] {
  const steps: Step[] = [];
  let before: { onset: number; time: number } | null = null;
  groups.forEach(({ onset, bar, keys }, g) => {
    const at = keys.map((_, k) => (marks[g]![k] === 'hit' ? (struck[g]![k] ?? times[g]!) : null));
    // The clock starts with the first notes, so there is no saying how long those took.
    if (before) {
      const { time, onset: from } = before;
      const took = (t: number | null) => (t == null ? null : Math.round((Math.max(0, t - time) * 1000) / (onset - from)));
      steps.push([bar === groups[g - 1]!.bar ? 0 : 1, ...keys.map(({ midi }, k): Press => (marks[g]![k] === 'hit' ? [midi, took(at[k]!)] : [midi]))]);
    }
    const known = at.filter((t) => t != null);
    if (known.length) before = { onset, time: Math.max(...known) };
  });
  return steps;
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

function median(x: readonly number[]): number {
  const s = x.toSorted((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0;
}

/** Ranking keys takes at least this many tests. The latest ones count, so that a key that gets better drops off the list. */
export const ENOUGH_TESTS = 5;
export const LATEST_TESTS = 30;
/** Keys that have come up less often than this can't be said to be slow. */
export const ENOUGH_NOTES = 4;

/** The few keys that slow a player down the most, or none while there is too little to go by. */
export function slowest(tests: readonly (readonly Step[])[], count = 3): KeySpeed[] {
  if (tests.length < ENOUGH_TESTS) return [];
  return keySpeeds(tests.slice(-LATEST_TESTS)).filter((k) => k.asked >= ENOUGH_NOTES && k.cost > 0).slice(0, count);
}
