import type { ScoreGroup } from './score.ts';

/** Holds from `onset` on. The beat is `beat` quarter notes long. */
export interface Tempo {
  onset: number;
  beat: number;
  bpm: number;
}

/** How loud to play, as a line through these points. Levels go up one by one from ppp at 0 to fff at 7. */
export type Dynamics = readonly (readonly [onset: number, level: number])[];

/** The tempo that is marked at a place in the score. */
export const tempoAt = (tempo: readonly Tempo[], onset: number): Tempo => tempo.findLast((t) => t.onset <= onset + 0.01) ?? tempo[0]!;

/** Seconds from the start to a place in the score, at the marked tempo. */
export function askedAt(tempo: readonly Tempo[], onset: number): number {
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
/** Notes to average over. A single note may well sound louder than it was played. */
const PASSAGE = 8;
/** Until a key has been heard more often than this, it is mostly taken to be as loud as any other. */
const DOUBT = 1;
/** Rounds of working out passages and keys in turn. They settle well before this. */
const ROUNDS = 30;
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

/** How loud each printed note was, in dB, laid out like the score. Null where that isn't known. */
export type Levels = readonly (readonly (number | null)[])[];

/** A few notes in a row: the level that is marked there, and how many levels louder it was, or softer if below zero. */
export interface Passage {
  marked: number;
  louder: number;
}

/**
 * Compares passages of about eight notes with their markings. What matters is mostly the difference between them, because
 * nobody knows how far the piano is from the microphone. Nor does every key reach it equally loudly, whoever plays, so what
 * each key adds of its own is worked out along with the passages and left out of them. `usual` is how loud this player was
 * before, if known. Null if there is too little to go by.
 */
export function passagesOf(groups: readonly ScoreGroup[], levels: Levels, dynamics: Dynamics, usual: number | null): { passages: Passage[]; usual: number } | null {
  const heard = groups.flatMap(({ onset, keys }, i) => {
    const marked = levelAt(dynamics, onset);
    return keys.flatMap(({ midi }, k) => (levels[i]![k] == null ? [] : [{ midi, marked, above: levels[i]![k]! - STEP * marked }]));
  });
  const count = Math.floor(heard.length / PASSAGE);
  if (!count) return null;
  const keys = heard.map((h) => h.midi);
  const passage = heard.map((_, i) => Math.floor((i * count) / heard.length));
  let [passages, adds]: [number[], number[]] = [[], []];
  for (let round = 0; round < ROUNDS; round++) {
    passages = averages(heard.map((h) => h.above - (adds[h.midi] ?? 0)), passage);
    adds = averages(heard.map((h, i) => h.above - passages[passage[i]!]!), keys, DOUBT);
  }
  const overall = mean(passages);
  const from = usual == null ? overall : Math.min(usual + LEEWAY * STEP, Math.max(usual - LEEWAY * STEP, overall));
  const marked = averages(heard.map((h) => h.marked), passage);
  return { passages: passages.map((p, i) => ({ marked: marked[i]!, louder: (p - from) / STEP })), usual: usual == null ? from : usual + LEARNING * (from - usual) };
}

/** Compares how loud each passage was with its marking. */
export function dynamicScore(groups: readonly ScoreGroup[], levels: Levels, dynamics: Dynamics, usual: number | null): DynamicScore | null {
  const heard = passagesOf(groups, levels, dynamics, usual);
  return heard && { accuracy: mean(heard.passages.map(({ louder }) => Math.min(1, Math.max(0, (WORTHLESS - Math.abs(louder)) / (WORTHLESS - RIGHT))))), usual: heard.usual };
}

const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/** The average of the values in each group. `zeros` more of them that are 0 are taken to be in every group. */
function averages(values: readonly number[], groups: readonly number[], zeros = 0): number[] {
  const sums: number[] = [];
  const counts: number[] = [];
  values.forEach((x, i) => {
    const g = groups[i]!;
    sums[g] = (sums[g] ?? 0) + x;
    counts[g] = (counts[g] ?? zeros) + 1;
  });
  return sums.map((sum, g) => sum / counts[g]!);
}
