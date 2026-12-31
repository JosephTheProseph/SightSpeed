import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { speedTest, type Material } from '../src/core/phrases.ts';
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
/** Whether a bar has more than one moment to it. */
const isPhrase = (bar: string) => bar.split('</staff>').some((staff) => staff.split('dur=').length > 2);
const barsOf = (mei: string) => mei.match(/<measure.*?<\/measure>/gs)!;

test('writes down what it asks for, with the signs that are needed in each bar', () => {
  // One phrase only: long enough for every bar to hold a bit of it.
  const { mei, groups } = speedTest([piece('F#4/ F4/ F#4/ G4/ F#4/', 1)], 1, dice(3));
  const page = readPage(mei);
  expect(groups.flatMap((g) => g.keys).every((k) => k.ids.every((id) => page.get(id) === k.midi))).toBe(true);
  expect(mei).toContain('<keySig sig="1s"/>');
});

test('puts a phrase on the stave where it is easier to read', () => {
  const upper = (steps: string) => /<note/.test(/<staff n="1">.*?<\/staff>/s.exec(speedTest([piece(steps)], 1, dice(1)).mei)![0]);
  expect(upper('/G4 /B4 /D5 /F5 /E5 /C5 /A4')).toBe(true);
  expect(upper('/E4 /C4 /D4 /B3 /A3 /F3 /E3')).toBe(false);
});

describe.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('a test at level %i', (level) => {
  const pieces = JSON.parse(readFileSync(`src/phrases/${level}.json`, 'utf8')) as Material[];
  const tests = Array.from({ length: 12 }, (_, seed) => speedTest(pieces, level, dice(seed)));

  test('is made of phrases of one to five notes, all of them crotchets', () => {
    for (const { mei, groups, from } of tests) {
      const bars = groups.map((g) => g.bar);
      const lengths = [...new Set(bars)].map((bar) => bars.filter((b) => b === bar).length);
      expect(from.length).toBe(lengths.length);
      expect(Math.max(...lengths)).toBeLessThanOrEqual(5);
      expect(groups.length).toBe(28 + 4 * (level - 1));
      expect(groups.every((g, i) => g.onset === i)).toBe(true);
      expect([...mei.matchAll(/ dur="(\d+)"/g)].every(([, dur]) => dur === '4')).toBe(true);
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
    for (const { mei } of tests) {
      const bars = barsOf(mei).map((b) => b.replace(/ (xml:id|n|right)="[^"]*"/g, '')).filter(isPhrase);
      expect(new Set(bars).size).toBe(bars.length);
    }
  });

  test('asks for as many notes a beat as any other, so that speeds can be compared', () => {
    const presses = tests.map(({ keys, groups }) => keys / groups.length);
    const usual = presses.reduce((a, b) => a + b) / presses.length;
    expect(Math.max(...presses.map((p) => Math.abs(p / usual - 1)))).toBeLessThan(0.1);
  });

  test('uses both staves', () => {
    const filled = tests.flatMap(({ mei }) => barsOf(mei).map((b) => ['1', '2'].map((s) => new RegExp(`<staff n="${s}">(?:(?!</staff>).)*<note`, 's').test(b))));
    for (const s of [0, 1]) expect(filled.filter((f) => f[s]).length / filled.length).toBeGreaterThan(0.25);
  });
});
