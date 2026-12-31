import { describe, expect, test } from 'vitest';
import { dynamicScore, levelAt, tempoAt, tempoScore, type Dynamics } from '../src/core/expression.ts';
import { scoreOf } from './helpers.ts';

/** Four bars of four quarter notes. */
const GROUPS = scoreOf(...Array.from({ length: 16 }, (_, i) => [60 + (i % 5)]));
const BARS = [0, 4, 8, 12, 16];

describe('tempoScore', () => {
  const ALLEGRO = [{ onset: 0, beat: 1, bpm: 120 }];
  const at = (beat: number) => GROUPS.map((_, i) => 1 + i * beat);

  test('gives full marks at the marked tempo, and very nearly at it', () => {
    expect(tempoScore(GROUPS, at(0.5), BARS, ALLEGRO)).toEqual({ accuracy: 1, pace: 1 });
    expect(tempoScore(GROUPS, at(0.52), BARS, ALLEGRO)!.accuracy).toBe(1);
  });

  test('counts too slow and too fast alike', () => {
    const [slow, fast] = [tempoScore(GROUPS, at(1), BARS, ALLEGRO)!, tempoScore(GROUPS, at(0.25), BARS, ALLEGRO)!];
    expect(slow.accuracy).toBeCloseTo(0.5 / 0.95);
    expect(fast.accuracy).toBeCloseTo(slow.accuracy);
    expect([slow.pace, fast.pace]).toEqual([0.5, 2]);
  });

  test('takes off only for the bar with a long stop in it', () => {
    const times = at(0.5).map((t, i) => (i >= 6 ? t + 6 : t));
    // The bar takes 8 seconds and not 2. The last lasts three beats, from its first note to its last.
    expect(tempoScore(GROUPS, times, BARS, ALLEGRO)!.accuracy).toBeCloseTo((4 + 4 * (0.25 / 0.95) + 4 + 3) / 15);
  });

  test('follows a change of tempo, and beats that are not quarter notes', () => {
    const times = GROUPS.map((_, i) => (i < 8 ? i : 8 + (i - 8) * 0.25));
    expect(tempoScore(GROUPS, times, BARS, [{ onset: 0, beat: 1, bpm: 60 }, { onset: 8, beat: 2, bpm: 120 }])).toEqual({ accuracy: 1, pace: 1 });
  });

  test('copes with notes that were skipped, or played after going back', () => {
    const times: (number | null)[] = at(0.5);
    times[4] = null;
    times[5] = 9;
    expect(tempoScore(GROUPS, times, BARS, ALLEGRO)!.accuracy).toBeGreaterThan(0.6);
    expect(tempoScore(GROUPS, GROUPS.map((_, i) => (i === 3 ? 1 : null)), BARS, ALLEGRO)).toBeNull();
  });
});

test('a tempo mark holds until the next one', () => {
  const marks = [{ onset: 0, beat: 1, bpm: 72 }, { onset: 6, beat: 0.5, bpm: 160 }];
  expect([0, 5.5, 6, 40].map((at) => tempoAt(marks, at).bpm)).toEqual([72, 72, 160, 160]);
});

describe('dynamicScore', () => {
  /** p for two bars, a crescendo over the third, then f. */
  const LINE: Dynamics = [[0, 2], [8, 2], [12, 5]];
  const WIDE = GROUPS.map((g) => ({ ...g, keys: [...g.keys, ...g.keys, ...g.keys] }));
  const played = (level: (onset: number) => number) => WIDE.map((g) => g.keys.map(() => level(g.onset)));

  test('reads the line of loudness between its points', () => {
    expect([0, 8, 10, 12, 15].map((at) => levelAt(LINE, at))).toEqual([2, 2, 3.5, 5, 5]);
    expect(levelAt([[0, 2], [4, 2], [4, 5]], 4)).toBe(5);
  });

  test('gives full marks to someone who follows the markings, however close the microphone', () => {
    for (const near of [-60, -20]) expect(dynamicScore(WIDE, played((at) => near + 4 * levelAt(LINE, at)), LINE, null)!.accuracy).toBe(1);
  });

  test('gives about half for playing everything alike, and next to nothing for doing the opposite', () => {
    expect(dynamicScore(WIDE, played(() => -30), LINE, null)!.accuracy).toBeGreaterThan(0.4);
    expect(dynamicScore(WIDE, played(() => -30), LINE, null)!.accuracy).toBeLessThan(0.7);
    expect(dynamicScore(WIDE, played((at) => -30 - 4 * levelAt(LINE, at)), LINE, null)!.accuracy).toBeLessThan(0.3);
  });

  test('is not misled by keys that reach the microphone louder or softer than others', () => {
    // Runs up and down two octaves, so that every key comes up both in the soft passages and in the loud ones.
    const runs = scoreOf(...Array.from({ length: 96 }, (_, i) => [48 + Math.abs((i % 34) - 17)]));
    const TERRACES: Dynamics = [[0, 2], [24, 2], [24, 5], [48, 5], [48, 2], [72, 2], [72, 5]];
    const through = (midi: number) => 5 * Math.sin(midi * 7);
    const take = (level: (onset: number) => number) => runs.map((g) => g.keys.map((k) => level(g.onset) + through(k.midi)));
    expect(dynamicScore(runs, take((at) => 4 * levelAt(TERRACES, at)), TERRACES, null)!.accuracy).toBeGreaterThan(0.99);
    const flat = dynamicScore(runs, take(() => 0), TERRACES, null)!.accuracy;
    expect(flat).toBeGreaterThan(0.35);
    expect(flat).toBeLessThan(0.45);
  });

  test('knows when a piece that is soft throughout was played loudly, once it knows the player', () => {
    const SOFT: Dynamics = [[0, 1]];
    const loud = played(() => -40 + 4 * 5);
    expect(dynamicScore(WIDE, loud, SOFT, null)!.accuracy).toBe(1);
    const { accuracy, usual } = dynamicScore(WIDE, loud, SOFT, -40)!;
    expect(accuracy).toBe(0);
    // It follows the player a little way, in case it is the microphone that has moved.
    expect(usual).toBeGreaterThan(-40);
    expect(usual).toBeLessThan(-37);
  });

  test('has nothing to say about a handful of notes', () => {
    expect(dynamicScore(GROUPS, GROUPS.map((_, i) => [i < 5 ? -30 : null]), LINE, null)).toBeNull();
  });
});
