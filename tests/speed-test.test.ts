import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { idOf, intervalsIn, type IntervalType } from '../src/core/intervals.ts';
import type { Material } from '../src/core/phrases.ts';
import type { ScoreGroup } from '../src/core/score.ts';
import { speedTest } from '../src/core/speed-test.ts';
import { readPage } from './reading.ts';

/** Repeatable random numbers. */
function dice(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const piece = (steps: string, key = 0): Material => ({ title: 'Study', composer: 'Somebody', key, steps });

interface Bar {
  /** The signatures that hold in it. */
  time: string;
  key: string;
  beats: number;
  /** For either stave, whether something is struck on each beat. */
  staves: boolean[][];
}

/** The bars as they are printed. */
function barsOf(mei: string): Bar[] {
  let [time, key] = ['', ''];
  return [...mei.matchAll(/<keySig sig="(\w+)"\/>|<meterSig count="(\d)" unit="(\d)"\/>|<measure.*?<\/measure>/gs)].flatMap(([text, sig, count, unit]) => {
    if (sig) key = sig;
    if (count) time = `${count}/${unit}`;
    if (sig || count) return [];
    const beats = (4 * Number(time[0])) / Number(time[2]);
    const staves = [...text.matchAll(/<staff.*?<\/staff>/gs)].map(([staff]) =>
      [...staff.matchAll(/<(note|chord|rest|mRest)\b([^>]*)/g)].flatMap(([, kind, about]) => {
        if (kind === 'mRest') return Array<boolean>(beats).fill(false);
        const dur = Number(/ dur="(\d)"/.exec(about!)?.[1] ?? 0);
        return Array<boolean>(dur && (4 / dur) * (about!.includes('dots="1"') ? 1.5 : 1)).fill(kind !== 'rest');
      }),
    );
    return [{ time, key, beats, staves }];
  });
}
/** Splits up a test where phrases begin. */
function phrasesOf(groups: readonly ScoreGroup[]): ScoreGroup[][] {
  const starts = groups.flatMap((g, i) => (g.first ? [i] : []));
  return starts.map((at, i) => groups.slice(at, starts[i + 1]));
}
/** Intervals that somebody finds hard, the hardest first. The first of either kind are not to be found anywhere. */
const WEAK = ([['melodic', 9, 1], ['melodic', 3, 5], ['melodic', -2, -3], ['melodic', 4, 7], ['melodic', -1, -1], ['harmonic', 9, 1], ['harmonic', 2, 3], ['harmonic', 5, 8]] as const).map(([kind, steps, semitones]): IntervalType => ({ kind, steps, semitones }));
const average = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length;

test('writes down what it asks for, with the signs that are needed in each bar', () => {
  const { mei, groups } = speedTest([piece('F#4/ F4/ F#4/ G4/ F#4/', 1)], 2, [], dice(3));
  const page = readPage(mei);
  expect(groups.flatMap((g) => g.keys).every((k) => k.ids.every((id) => page.get(id) === k.midi))).toBe(true);
  expect(mei).toContain('<keySig sig="1s"/>');
});

test('puts a phrase on the stave where it is easier to read', () => {
  const upper = (steps: string) => /<note/.test(/<staff n="1">.*?<\/staff>/s.exec(speedTest([piece(steps)], 2, [], dice(1)).mei)![0]);
  expect(upper('/G4 /B4 /D5 /F5 /E5 /C5 /A4')).toBe(true);
  expect(upper('/E4 /C4 /D4 /B3 /A3 /F3 /E3')).toBe(false);
});

test('gives up rather than search for ever where there is nothing to find', () => {
  expect(() => speedTest([piece('/')], 2, [], dice(1))).toThrow('too little');
});

describe.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('a test at level %i', (level) => {
  const pieces = JSON.parse(readFileSync(`src/phrases/${level}.json`, 'utf8')) as Material[];
  const tests = Array.from({ length: 16 }, (_, seed) => speedTest(pieces, level, seed % 2 ? WEAK : [], dice(seed))).map((t) => ({ ...t, bars: barsOf(t.mei) }));

  test('fills every bar on either stave', () => {
    for (const { bars, groups } of tests) {
      expect(bars.every((b) => b.staves.length === 2 && b.staves.every((s) => s.length === b.beats))).toBe(true);
      expect(groups.at(-1)!.bar).toBe(bars.length);
    }
  });

  test('is in a time that suits the level, and changes once halfway from level 4 up', () => {
    const times = level < 4 ? ['3/4', '4/4'] : ['2/2', '3/4', '4/4', '5/4', '6/4'];
    expect([...new Set(tests.flatMap((t) => t.bars.map((b) => b.time)))].sort()).toEqual(times);
    for (const { bars, mei } of tests) {
      const changes = bars.flatMap((b, i) => (i && (b.time !== bars[i - 1]!.time || b.key !== bars[i - 1]!.key) ? [i] : []));
      expect(changes.length).toBe(level < 4 ? 0 : 1);
      expect(mei.match(/right="dbl"/g)?.length ?? 0).toBe(changes.length);
      if (!changes.length) continue;
      const [before, after] = [bars[changes[0]! - 1]!, bars[changes[0]!]!];
      expect(before.time !== after.time && before.beats === after.beats).toBe(false);
      const length = (some: Bar[]) => some.reduce((sum, b) => sum + b.beats, 0);
      expect(Math.abs(length(bars.slice(0, changes[0])) / length(bars) - 0.5)).toBeLessThan(0.1);
    }
  });

  test('shows a key signature at least every other time, and always from level 4 up', () => {
    expect(tests.filter((t) => t.bars.some((b) => b.key !== '0')).length).toBeGreaterThanOrEqual(level < 4 ? tests.length / 2 : tests.length);
  });

  test('rests at the end of about one bar in three, and nowhere else', () => {
    for (const { bars, groups } of tests) {
      const silent = bars.map((b) => Array.from({ length: b.beats }, (_, i) => !b.staves[0]![i] && !b.staves[1]![i]));
      expect(silent.every((beats) => !beats.slice(0, -1).includes(true))).toBe(true);
      expect(silent.at(-1)!.includes(true)).toBe(false);
      const rests = silent.filter((beats) => beats.includes(true)).length;
      expect(rests / bars.length).toBeGreaterThan(0.2);
      expect(rests / bars.length).toBeLessThan(0.45);
      expect(groups.filter((g) => g.rest === 1).length).toBe(rests);
    }
  });

  test('is made of phrases of one to five notes, all of them crotchets', () => {
    for (const { mei, groups, from } of tests) {
      const phrases = phrasesOf(groups);
      expect(phrases.length).toBe(from.length);
      expect(phrases.flat()).toEqual(groups);
      expect(Math.max(...phrases.map((p) => p.length))).toBeLessThanOrEqual(5);
      expect(phrases.every((p) => p.every((g, i) => g.onset === p[0]!.onset + i))).toBe(true);
      expect(Math.abs(groups.length - (28 + 4 * (level - 1)))).toBeLessThanOrEqual(3);
      expect([...mei.matchAll(/<(?:note|chord)[^>]* dur="(\d+)"/g)].every(([, dur]) => dur === '4')).toBe(true);
    }
  });

  test('asks for the notes that are printed, and no more than a hand can hold', () => {
    for (const { mei, groups, keys } of tests) {
      const page = readPage(mei);
      expect(groups.flatMap((g) => g.keys.flatMap((k) => k.ids.filter((id) => page.get(id) !== k.midi)))).toEqual([]);
      expect(groups.flatMap((g) => g.keys).length).toBe(keys);
      expect(Math.max(...groups.map((g) => g.keys.length))).toBeLessThanOrEqual(10);
    }
  });

  test('changes from one time to the next, and does not repeat a phrase', () => {
    expect(new Set(tests.map((t) => t.mei)).size).toBe(tests.length);
    for (const { groups } of tests) {
      const phrases = phrasesOf(groups).filter((p) => p.length > 1).map((p) => p.map((g) => g.keys.map((k) => k.midi).join('+')).join(' '));
      expect(new Set(phrases).size).toBe(phrases.length);
    }
  });

  test('asks for as many notes a beat as any other, so that speeds can be compared', () => {
    const presses = tests.map(({ keys, groups }) => keys / groups.length);
    expect(Math.max(...presses.map((p) => Math.abs(p / average(presses) - 1)))).toBeLessThan(0.1);
  });

  test('keeps both hands busy', () => {
    for (const { bars } of tests) {
      for (const s of [0, 1]) {
        const waits = bars.flatMap((b) => b.staves[s]!).map((struck) => (struck ? ' ' : '-')).join('').split(' ');
        expect(Math.max(...waits.map((w) => w.length))).toBeLessThanOrEqual(24);
      }
    }
  });

  test('gives every other phrase to what a player finds hard: the three hardest of either kind that there are', () => {
    const [hard, next] = [[1, 2, 3, 6, 7], [4]].map((which) => which.map((i) => idOf(WEAK[i]!))) as [string[], string[]];
    /** What share of the phrases has one of these intervals in it, for somebody with these weaknesses or without. */
    const share = (ids: string[], practice: 0 | 1) =>
      average(
        tests.filter((_, seed) => seed % 2 === practice).flatMap(({ mei, groups }) => {
          const found = intervalsIn(mei, groups).filter((i) => ids.includes(idOf(i)));
          let end = 0;
          return phrasesOf(groups).map(({ length }) => {
            const from = end;
            end += length;
            return found.some((i) => i.from[0] >= from && i.to[0] < end) ? 1 : 0;
          });
        }),
      );
    expect(share(hard, 1)).toBeGreaterThan(0.45);
    expect(share(hard, 1)).toBeGreaterThan(1.25 * share(hard, 0));
    // The fourth in line has to wait.
    expect(share(next, 1)).toBeLessThan(share(next, 0) + 0.15);
  });
});
