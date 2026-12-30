import { describe, expect, test } from 'vitest';
import type { Marking } from '../src/core/marking.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from '../src/core/picker.ts';
import { summarise, Take } from '../src/core/take.ts';
import { played, SCALE, scoreOf } from './helpers.ts';

const FRAME = 0.032;

/** Frames of probabilities in which each note is a short peak. */
function framesOf(notes: { time: number; midi: number; confidence: number }[], seconds: number): Float32Array {
  const frames = new Float32Array(Math.ceil(seconds / FRAME) * KEYS);
  for (const n of notes) {
    const at = Math.round(n.time / FRAME);
    for (const [d, share] of [[-1, 0.3], [0, 1], [1, 0.6]] as const) frames[(at + d) * KEYS + n.midi - LOWEST_MIDI] = n.confidence * share;
  }
  return frames;
}

describe('NotePicker', () => {
  test('reports one note per peak', () => {
    const picker = new NotePicker(FRAME);
    const frames = framesOf([{ time: 0.32, midi: 60, confidence: 0.9 }, { time: 0.48, midi: 60, confidence: 0.8 }, { time: 0.48, midi: 21, confidence: 0.5 }], 1);
    const out = [];
    for (let i = 0; i < frames.length; i += KEYS) out.push(...picker.push(frames.subarray(i, i + KEYS)));
    expect(out.map((n) => [n.midi, Math.round(n.time * 100) / 100])).toEqual([[60, 0.32], [21, 0.48], [60, 0.48]]);
  });
});

describe('Take', () => {
  test('measures notes per minute between the first and last notes', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf(played(SCALE, 0.5), 6));
    expect(take.done).toBe(true);
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, total: 8, accuracy: 1, complete: true });
    expect(r.seconds).toBeCloseTo(3.5, 1);
    expect(r.npm).toBeCloseTo((8 * 60) / 3.5, -1);
  });

  test('starts the clock on the first note of the piece, not on noise before it', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf([{ time: 0.3, midi: 40, confidence: 0.3 }], 0.8));
    expect(take.startedAt).toBeNull();
    take.push(framesOf(played(SCALE), 6));
    expect(take.startedAt).toBeCloseTo(1.8, 1);
  });

  test('is not done while there is more to play', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf(played(SCALE.slice(0, 5)), 10));
    expect(take.done).toBe(false);
    expect(take.silence).toBeGreaterThan(5);
    expect(take.finish().complete).toBe(false);
  });

  test('finishes by itself when the last note is wrong, and counts it as missed', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const heard = played(SCALE);
    heard[7] = { ...heard[7]!, midi: 74 };
    take.push(framesOf(heard, 6));
    expect(take.done).toBe(false);
    take.push(framesOf([], 4));
    expect(take.done).toBe(true);
    const r = take.finish();
    expect(r).toMatchObject({ correct: 7, missed: 1, complete: true });
    expect(r.accuracy).toBeCloseTo(7 / 8);
  });

  test('does not mistake a note dying away for the same note played again', () => {
    const score = [[60], [60], [64], [65], [67]];
    const heard = played(score).filter((_, i) => i !== 1);
    const frames = framesOf(heard, 4);
    const struck = Math.round(heard[0]!.time / FRAME);
    for (let d = 1; d < 10; d++) frames[(struck + d) * KEYS + 60 - LOWEST_MIDI] = 0.9 * 0.7 ** d;
    const take = new Take(scoreOf(...score), FRAME);
    take.push(frames);
    expect(take.finish().marks.flat()).toEqual(['hit', 'missed', 'hit', 'hit', 'hit']);
  });

  test('forgives a player who goes back a little, but keeps the clock running', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const again = [...SCALE.slice(0, 4), [66], ...SCALE.slice(2)];
    take.push(framesOf(played(again), 8));
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, complete: true });
    expect(r.wrong.map((w) => w.midi)).toEqual([66]);
    expect(r.seconds).toBeCloseTo((again.length - 1) * 0.5, 1);
  });

  test('starts afresh when the player goes back to the beginning', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const again = [...SCALE.slice(0, 3), [66], ...SCALE];
    take.push(framesOf(played(again), 8));
    expect(take.startedAt).toBeCloseTo(1 + 4 * 0.5, 1);
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, accuracy: 1, complete: true });
    expect(r.seconds).toBeCloseTo(3.5, 1);
  });

  test('shows the note being played as still open', () => {
    const take = new Take(scoreOf([60], [48, 64], [62]), FRAME);
    take.push(framesOf(played([[60], [48]]), 1.8));
    expect(take.liveMarks()).toEqual([['hit'], ['hit', 'unreached'], ['unreached']]);
    expect(take.next).toBe(1);
  });
});

describe('summarise', () => {
  const groups = scoreOf([60], [62], [64], [65]);
  const marking = (over: Partial<Marking>): Marking => ({ marks: [['hit'], ['hit'], ['hit'], ['hit']], times: [1, 2, 3, 4], wrong: [], ...over });

  test('counts a wrong note played for a right one as one mistake', () => {
    const r = summarise(groups, marking({ marks: [['hit'], ['missed'], ['hit'], ['hit']], times: [1, null, 3, 4], wrong: [{ time: 2, midi: 63, confidence: 1, group: 1 }] }));
    expect(r.accuracy).toBeCloseTo(3 / 4);
    expect(r.npm).toBeCloseTo(60);
  });

  test('counts an extra wrong note as a mistake of its own', () => {
    expect(summarise(groups, marking({ wrong: [{ time: 2.5, midi: 63, confidence: 1, group: 1 }] })).accuracy).toBeCloseTo(4 / 5);
  });

  test('gives no speed for a single note', () => {
    expect(summarise(groups, marking({ marks: [['hit'], ['unreached'], ['unreached'], ['unreached']], times: [1, null, null, null] }))).toMatchObject({ npm: 0, complete: false });
  });
});
