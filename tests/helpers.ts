import type { HeardNote } from '../src/core/follower.ts';
import { KEYS, LOWEST_MIDI } from '../src/core/picker.ts';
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

/** Seconds that one frame of sound covers. */
export const FRAME = 0.032;

/** Frames of probabilities in which each note is a short peak. */
export function framesOf(notes: { time: number; midi: number; confidence: number }[], seconds: number): Float32Array {
  const frames = new Float32Array(Math.ceil(seconds / FRAME) * KEYS);
  for (const n of notes) {
    const at = Math.round(n.time / FRAME);
    for (const [d, share] of [[-1, 0.3], [0, 1], [1, 0.6]] as const) frames[(at + d) * KEYS + n.midi - LOWEST_MIDI] = n.confidence * share;
  }
  return frames;
}

/** Rises that say a note was struck at each of these times and at no other. */
export function risesOf(notes: { time: number; midi: number }[], seconds: number): Float32Array {
  const rises = new Float32Array(Math.ceil(seconds / FRAME) * KEYS);
  for (const n of notes) rises[Math.round(n.time / FRAME) * KEYS + n.midi - LOWEST_MIDI] = 15;
  return rises;
}
