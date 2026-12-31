import type { ScoreGroup } from './score.ts';

/** Holds from `onset` on. The beat is `beat` quarter notes long. */
export interface Tempo {
  onset: number;
  beat: number;
  bpm: number;
}

/** How loud to play, as a line through these points. Levels go up one by one from ppp at 0 to fff at 7. */
export type Dynamics = readonly (readonly [onset: number, level: number])[];

/** Seconds from the start to a place in the score, at the marked tempo. */
function askedAt(tempo: readonly Tempo[], onset: number): number {
  return tempo.reduce((sum, t, i) => {
    const until = Math.min(onset, tempo[i + 1]?.onset ?? Infinity);
    return sum + (Math.max(0, until - t.onset) / t.beat) * (60 / t.bpm);
  }, 0);
}

/** A bar this close to the marked tempo is as good as on it. */
const ON_TEMPO = 0.95;

export interface TempoScore {
  /** 0 to 1. */
  accuracy: number;
  /** Speed overall, as a share of the marked one. */
  pace: number;
}

/**
 * Compares how long each bar took with how long it should take. Half the marked tempo is worth half, and so is twice.
 * `times` says when each group was struck and `bars` where the bar lines are. Null if there is too little to go by.
 */
export function tempoScore(groups: readonly ScoreGroup[], times: readonly (number | null)[], bars: readonly number[], tempo: readonly Tempo[]): TempoScore | null {
  const barOf = (onset: number) => bars.findLastIndex((at) => at <= onset + 0.01);
  const struck = groups.flatMap(({ onset }, i) => (times[i] == null ? [] : [{ onset, time: times[i] }]));
  // Leave out notes that were skipped at first and only played after going back for them.
  for (let i = struck.length - 2; i >= 0; i--) if (struck[i]!.time >= struck[i + 1]!.time) struck.splice(i, 1);
  // A bar lasts from its first note to the first note of the next, and the last bar to its last note.
  const points = struck.slice(0, 1);
  for (const p of struck.slice(1)) if (p === struck.at(-1) || barOf(p.onset) > barOf(points.at(-1)!.onset)) points.push(p);

  let [length, near, asked, played] = [0, 0, 0, 0];
  points.slice(1).forEach((to, i) => {
    const from = points[i]!;
    const should = askedAt(tempo, to.onset) - askedAt(tempo, from.onset);
    const did = to.time - from.time;
    length += to.onset - from.onset;
    near += (to.onset - from.onset) * Math.min(1, Math.min(should / did, did / should) / ON_TEMPO);
    asked += should;
    played += did;
  });
  return length > 0 ? { accuracy: near / length, pace: asked / played } : null;
}

/** The marked level at a place in the score. */
export function levelAt(line: Dynamics, onset: number): number {
  const i = Math.max(0, line.findLastIndex(([at]) => at <= onset + 0.01));
  const [from, low] = line[i]!;
  const [to, high] = line[i + 1] ?? [Infinity, low];
  return low + ((high - low) * Math.max(0, onset - from)) / (to - from);
}

/** How much louder one level is than the one below it, in dB. */
const STEP = 4;
/** Notes to average over. One note alone is as likely to sound loud because of its place on the keyboard or its neighbours. */
const PASSAGE = 8;
/** A passage no more than this many levels off is as good as right, and one that is off by the second number is worth nothing. */
const RIGHT = 0.75;
const WORTHLESS = 2;
/** How many levels a take may be louder or softer throughout than this player usually is without losing anything. */
const LEEWAY = 1;
/** How quickly the idea of what is usual follows the player, and the microphone, from take to take. */
const LEARNING = 0.3;

export interface DynamicScore {
  /** 0 to 1. */
  accuracy: number;
  /** Loudness to expect of this player from now on: what they would play at ppp, in dB. */
  usual: number;
}

/**
 * Compares how loud each passage was with its marking. What matters is mostly the difference between passages, because
 * nobody knows how far the piano is from the microphone. `levels` says how loud each printed note was in dB, and `usual`
 * how loud this player was before, if known. Null if there is too little to go by.
 */
export function dynamicScore(groups: readonly ScoreGroup[], levels: readonly (readonly (number | null)[])[], dynamics: Dynamics, usual: number | null): DynamicScore | null {
  const above = groups.flatMap((g, i) => levels[i]!.flatMap((x) => (x == null ? [] : [x - STEP * levelAt(dynamics, g.onset)])));
  if (above.length < PASSAGE) return null;
  const count = Math.floor(above.length / PASSAGE);
  const passages = Array.from({ length: count }, (_, i) => mean(above.slice((i * above.length) / count, ((i + 1) * above.length) / count)));
  const overall = mean(passages);
  const from = usual == null ? overall : Math.min(usual + LEEWAY * STEP, Math.max(usual - LEEWAY * STEP, overall));
  const worth = passages.map((p) => Math.min(1, Math.max(0, (WORTHLESS - Math.abs(p - from) / STEP) / (WORTHLESS - RIGHT))));
  return { accuracy: mean(worth), usual: usual == null ? from : usual + LEARNING * (from - usual) };
}

const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/**
 * Every right note is worth half for being right, a quarter for its tempo and a quarter for how loud it was. Whatever
 * could not be measured leaves its share to the rest.
 */
export function totalAccuracy(notes: number, tempo: number | null, dynamics: number | null): number {
  const parts = [[1, 0.5], [tempo, 0.25], [dynamics, 0.25]].filter((p): p is [number, number] => p[0] != null);
  return (notes * parts.reduce((sum, [x, share]) => sum + x * share, 0)) / parts.reduce((sum, [, share]) => sum + share, 0);
}
