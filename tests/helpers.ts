import type { HeardNote } from '../src/core/follower.ts';
import type { ScoreGroup } from '../src/core/score.ts';

/** A score with one group per beat, from lists of MIDI numbers. */
export function scoreOf(...beats: number[][]): ScoreGroup[] {
  return beats.map((keys, i) => ({ onset: i, bar: 1 + Math.floor(i / 4), keys: keys.map((midi, k) => ({ midi, ids: [`n${i}-${k}`] })) }));
}

/** Notes as heard from a player who takes `beat` seconds per group, starting after one second. */
export function played(beats: number[][], beat = 0.5, confidence = 0.95): HeardNote[] {
  return beats.flatMap((keys, i) => keys.map((midi, k) => ({ time: 1 + i * beat + k * 0.01, midi, confidence })));
}

export const SCALE = [[60], [62], [64], [65], [67], [69], [71], [72]];
