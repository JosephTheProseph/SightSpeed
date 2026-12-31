import { describe, expect, test } from 'vitest';
import { figure, judge, METRICS, trend, type Scores } from '../src/core/scores.ts';
import type { Result } from '../src/core/take.ts';

describe('the trend', () => {
  test('compares a result with the one before it', () => {
    expect(trend([120])).toEqual({ change: 'first', by: 0, streak: 0 });
    expect(trend([120, 132])).toEqual({ change: 'better', by: 12, streak: 1 });
    expect(trend([120, 132, 131])).toEqual({ change: 'worse', by: 1, streak: 0 });
    expect(trend([120, 120])).toEqual({ change: 'same', by: 0, streak: 0 });
  });

  test('counts improvements in a row, and starts again after a worse result', () => {
    expect(trend([1, 2, 3, 4]).streak).toBe(3);
    expect(trend([1, 2, 3, 4, 5]).streak).toBe(4);
    expect(trend([1, 2, 3, 2, 5]).streak).toBe(1);
  });

  test('neither ends a streak nor adds to it when a result is the same again', () => {
    expect(trend([1, 2, 3, 3])).toEqual({ change: 'same', by: 0, streak: 2 });
    expect(trend([1, 2, 3, 3, 4]).streak).toBe(3);
  });

  test('takes a perfect score for an improvement, however often it comes', () => {
    expect(trend([98, 100, 100, 100], 100)).toEqual({ change: 'better', by: 0, streak: 3 });
    expect(trend([98, 100, 99], 100).change).toBe('worse');
  });
});

test('figures are rounded so that 100% means perfect', () => {
  const scores: Scores = { npm: 141.6, accuracy: 0.999, tempo: null, dynamics: 0.29, total: 1 };
  expect(METRICS.speed.map((m) => figure(m, scores))).toEqual([142, 99]);
  expect(METRICS.read.map((m) => figure(m, scores))).toEqual([100, null, 29, 99]);
});

describe('an attempt', () => {
  const groups = Array.from({ length: 16 }, (_, i) => ({ onset: i, bar: 1 + Math.floor(i / 4), keys: [{ midi: 60 + i, ids: [`n${i}`] }] }));
  const played = (secondsPerNote: number) => ({ npm: 60 / secondsPerNote, accuracy: 0.8, times: groups.map((g) => g.onset * secondsPerNote), levels: groups.map(() => [-30]) }) as unknown as Result;
  const marked = { bars: [0, 4, 8, 12, 16], tempo: [{ onset: 0, beat: 1, bpm: 60 }], dynamics: [[0, 4]] as [number, number][] };

  test('is judged by speed and right notes in Speed mode', () => {
    const { scores, usual } = judge(groups, played(0.5), null, -50);
    expect(scores).toEqual({ npm: 120, accuracy: 0.8, tempo: null, dynamics: null, total: null });
    expect(usual).toBe(-50);
  });

  test('is judged by tempo, dynamics and notes together in Read mode', () => {
    const right = judge(groups, played(1), marked, null);
    expect(right.scores).toMatchObject({ accuracy: 0.8, tempo: 1, dynamics: 1 });
    expect(right.scores.total).toBeCloseTo(0.8);
    expect(right.usual).toBeCloseTo(-46);
    const slow = judge(groups, played(2), marked, null);
    expect(slow.pace).toBeCloseTo(0.5);
    expect(slow.scores.total).toBeLessThan(0.75);
  });
});
