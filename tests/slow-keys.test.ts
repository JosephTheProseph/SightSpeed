import { describe, expect, test } from 'vitest';
import type { Mark } from '../src/core/marking.ts';
import { badness, ENOUGH_TESTS, keySpeeds, LATEST_TESTS, ranked, stepsOf, worstKeys, type Step } from '../src/core/slow-keys.ts';
import { scoreOf } from './helpers.ts';

describe('what is kept of a test', () => {
  // Single notes, half a second apart. The last begins another phrase.
  const groups = scoreOf([60], [62], [64], [65], [67]);
  groups[4]!.first = true;
  const hits: Mark[][] = groups.map(() => ['hit']);
  const times = [1, 1.5, 2, 2.5, 3];
  const struck = times.map((t) => [t]);

  test('is how long each key took from the beat before, and where phrases begin', () => {
    // The clock starts with the first note, so there is no saying how long that one took.
    expect(stepsOf(groups, { marks: hits, times, struck })).toEqual([[0, [62, 500]], [0, [64, 500]], [0, [65, 500]], [1, [67, 500]]]);
  });

  test('leaves out the time of a note that was missed or wrong, and shares out the wait around it', () => {
    const marks: Mark[][] = [['hit'], ['hit'], ['missed'], ['hit'], ['wrong']];
    const steps = stepsOf(groups, { marks, times: [1, 1.5, null, 2.7, null], struck: [[1], [1.5], [null], [2.7], [null]] });
    expect(steps).toEqual([[0, [62, 500]], [0, [64]], [0, [65, 600]], [1, [67]]]);
  });

  test('leaves out the time after a rest, which may or may not have been kept', () => {
    const rested = scoreOf([60], [62], [64], [65], [67]).map((g, i) => (i < 3 ? g : { ...g, onset: g.onset + 1, ...(i === 3 && { first: true, rest: 1 }) }));
    expect(stepsOf(rested, { marks: hits, times: [1, 1.5, 2, 3, 3.5], struck: [[1], [1.5], [2], [3], [3.5]] })).toEqual([[0, [62, 500]], [0, [64, 500]], [1, [65, null]], [0, [67, 500]]]);
    // Nor is there any telling if the note after the rest was missed and the next one was not.
    const marks: Mark[][] = [['hit'], ['hit'], ['hit'], ['missed'], ['hit']];
    expect(stepsOf(rested, { marks, times: [1, 1.5, 2, null, 3.5], struck: [[1], [1.5], [2], [null], [3.5]] }).slice(2)).toEqual([[1, [65]], [0, [67, null]]]);
  });

  test('waits for the last note of a chord, and times each key of the next one by itself', () => {
    const chords = scoreOf([60, 64], [62, 65]);
    const steps = stepsOf(chords, { marks: [['hit', 'hit'], ['hit', 'hit']], times: [1, 1.8], struck: [[1, 1.2], [1.8, 2]] });
    expect(steps).toEqual([[0, [62, 600], [65, 800]]]);
  });
});

describe('what is kept of a Read test', () => {
  // Two crotchets, two quavers and a minim, at 60 crotchets a minute and then at 120.
  const groups = scoreOf([60], [62], [64], [65], [67], [69]).map((g, i) => ({ ...g, onset: [0, 1, 1.5, 2, 4, 5][i]! }));
  const tempo = [{ onset: 0, beat: 1, bpm: 60 }, { onset: 4, beat: 1, bpm: 120 }];
  const hits: Mark[][] = groups.map(() => ['hit']);
  const timed = (times: number[]) => stepsOf(groups, { marks: hits, times, struck: times.map((t) => [t]) }, tempo).map(([where, press]) => [where, press![1]]);

  test('is nothing out of the ordinary for a player who keeps time, however fast', () => {
    expect(timed([1, 2, 2.5, 3, 5, 5.5])).toEqual(Array.from({ length: 5 }, () => [2, 1000]));
    expect(timed([1, 3, 4, 5, 9, 10])).toEqual(Array.from({ length: 5 }, () => [2, 2000]));
  });

  test('counts being late by the same time alike before a quaver and a crotchet', () => {
    // Half a second late for the first crotchet, and again for the second quaver.
    expect(timed([1, 2.5, 3, 4, 6, 6.5])).toEqual([[2, 1500], [2, 1000], [2, 1500], [2, 1000], [2, 1000]]);
  });

  test('has no time for a note that was played before the last one, by going back', () => {
    expect(timed([1, 6, 6.5, 3, 5, 5.5])[2]).toEqual([2, null]);
  });
});

/** A test of single notes that each take 500 ms, but for those that `took` says otherwise about. */
const steady = (keys: number[], took: Record<number, number | undefined> = {}): Step[] => keys.map((midi, i) => [i % 4 ? 0 : 1, midi in took ? (took[midi] == null ? [midi] : [midi, took[midi]]) : [midi, 500]]);
const KEYS = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79];
const times = <T>(n: number, x: T): T[] => Array.from({ length: n }, () => x);

describe('slow keys', () => {
  test('come out worst first, with how much longer they take', () => {
    const [first, second, third] = keySpeeds(times(20, steady(KEYS, { 65: 1000, 71: 750 })));
    expect([first!.midi, second!.midi]).toEqual([65, 71]);
    expect(first!.slower).toBeCloseTo(1);
    expect(second!.slower).toBeCloseTo(0.5);
    expect(third!.cost).toBeCloseTo(0);
  });

  test('do not depend on how fast the player is', () => {
    const half = steady(KEYS, { 65: 1000 });
    const full = half.map(([first, ...presses]): Step => [first, ...presses.map(([midi, ms]): [number, number] => [midi, ms! / 2])]);
    expect(keySpeeds(times(10, full))[0]).toEqual(keySpeeds(times(10, half))[0]);
  });

  test('include those that are often played wrong', () => {
    const [first] = keySpeeds(times(20, steady(KEYS, { 67: undefined })));
    expect(first).toMatchObject({ midi: 67, asked: 20, right: 0, slower: 0 });
    expect(first!.cost).toBeGreaterThan(0.5);
  });

  test('are not blamed for beginning a phrase, which takes everyone longer', () => {
    // C, G and D begin the phrases here, and each of those waits is twice as long.
    const begins = times(20, KEYS.map((midi, i): Step => [i % 4 ? 0 : 1, [midi, i % 4 ? 500 : 1000]]));
    expect(keySpeeds(begins).every((k) => Math.abs(k.cost) < 0.01)).toBe(true);
  });

  test('need more than one slip to get to the top', () => {
    const tests = times(10, steady(KEYS, { 72: 800 }));
    const slip = steady([61, ...KEYS], { 61: undefined, 72: 800 });
    expect(worstKeys([...tests, slip], 'speed')[0]!.midi).toBe(72);
  });
});

describe('the slowest few', () => {
  const slow = { 65: 1000, 71: 900, 76: 800, 79: 700 };

  test('are three keys, once there have been enough tests', () => {
    expect(worstKeys(times(ENOUGH_TESTS - 1, steady(KEYS, slow)), 'speed')).toEqual([]);
    expect(worstKeys(times(ENOUGH_TESTS, steady(KEYS, slow)), 'speed').map((k) => k.midi)).toEqual([65, 71, 76]);
  });

  test('leave out keys that are no slower than the others', () => {
    expect(worstKeys(times(10, steady(KEYS)), 'speed')).toEqual([]);
    expect(worstKeys(times(10, steady(KEYS, { 65: 1000 })), 'speed').map((k) => k.midi)).toEqual([65]);
  });

  test('go by the latest tests, so that a key that has been learnt drops off the list', () => {
    const before = times(100, steady(KEYS, { 65: 1500 }));
    const since = times(LATEST_TESTS, steady(KEYS, { 71: 900 }));
    expect(worstKeys([...before, ...since], 'speed').map((k) => k.midi)).toEqual([71]);
  });
});

describe('the least accurate', () => {
  test('are named by their share of right notes, once they have come up ten times', () => {
    const slips = [...times(6, steady(KEYS, { 65: undefined, 72: undefined })), ...times(6, steady(KEYS, { 65: undefined })), ...times(2, steady([...KEYS, 61, 61, 61, 61], { 61: undefined }))];
    // C sharp was never right, but it only came up eight times.
    const worst = worstKeys(slips, 'accuracy');
    expect(worst.map((k) => [k.midi, k.right, k.asked])).toEqual([[65, 2, 14], [72, 8, 14]]);
    const keys = keySpeeds(slips);
    expect(badness(worst[0]!, 'accuracy')).toBeCloseTo(12 / 14);
    expect(badness(keys.find((k) => k.midi === 61)!, 'accuracy')).toBeNull();
    // Those that came up too seldom to tell go to the end.
    expect(ranked(keys, 'accuracy').map((k) => k.midi).filter((m) => [61, 65, 72].includes(m))).toEqual([65, 72, 61]);
  });

  test('do not include any key that was always right', () => {
    expect(worstKeys(times(20, steady(KEYS, { 65: 2000 })), 'accuracy')).toEqual([]);
  });

  test('go by tests in both modes', () => {
    const read = steady(KEYS, { 71: undefined }).map(([, ...presses]): Step => [2, ...presses]);
    expect(worstKeys([...times(6, steady(KEYS)), ...times(6, read)], 'accuracy').map((k) => [k.midi, k.right, k.asked])).toEqual([[71, 6, 12]]);
  });
});
