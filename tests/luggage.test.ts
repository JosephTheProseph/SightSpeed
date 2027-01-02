import { deflateSync, strFromU8, strToU8 } from 'fflate';
import { expect, test } from 'vitest';
import { hasLuggage, pack, unpack, type Luggage } from '../src/luggage.ts';
import type { PastResult, Test } from '../src/store.ts';

const at = '2026-12-31T12:00:00.000Z';
const result: PastResult = { mode: 'read', level: 3, excerpt: 'fur-elise-2', at, seconds: 30.5, npm: 97.25, accuracy: 0.96, tempo: 1, dynamics: null, total: 0.98 };
const full: Test = {
  at,
  result,
  steps: [[1, [60, 512], [64]], [0, [62, null]], [2, [21, 0], [108]]],
  intervals: { at, tests: 1, melodic: { '1,2': [4, 3, [60, 28, 62, 29, -1]], '-2,-3': [2, 2] }, harmonic: { '3,6': [1, 0, [60, 28, 66, 31]] } },
};
const sum: Test = { at: '2026-12-30T12:00:00.000Z', intervals: { at: '2026-12-30T12:00:00.000Z', tests: 12, melodic: {}, harmonic: {} } };
const settings = { mode: 'read', level: 3, staff: 44, style: 'modern', cents: -12.5, loudness: null, noteLevel: 18.3, metronome: true, heat: 'accuracy' } as const;

const through = (luggage: unknown) => unpack(pack(luggage as Luggage));

test('tests and settings arrive as they left', () => {
  const luggage = { tests: [sum, full, { at, result: { ...result, mode: 'speed', excerpt: null, tempo: null, total: null } as const }], settings: { ...settings, loudness: 2 } };
  const address = pack(luggage);
  expect(address).toMatch(/^#bring=[\w-]+$/);
  expect(hasLuggage(address)).toBe(true);
  expect(unpack(address)).toEqual(luggage);
});

test('a year of daily practice fits into an address', () => {
  const key = (i: number) => 40 + ((i * 7919) % 47);
  const played = (day: number): Test => {
    const at = new Date(Date.UTC(2026, 0, 1, 0, day)).toISOString();
    return {
      at,
      result: { ...result, at, npm: 60 + ((day * 31) % 97) / 3, accuracy: ((day * 17) % 100) / 100 },
      steps: day < 3450 ? undefined : Array.from({ length: 60 }, (_, i) => [0, [key(i + day), (i * day * 37) % 1900]]),
      intervals: { at, tests: 1, melodic: Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`${i - 7},${2 * (i - 7)}`, [5, 4, [60, 28, 62, 29]]])), harmonic: {} },
    };
  };
  const luggage = { tests: Array.from({ length: 3650 }, (_, day) => played(day)), settings: {} };
  const address = pack(luggage);
  // Chrome takes up to 2 MB.
  expect(address.length).toBeLessThan(1e6);
  expect(unpack(address)!.tests).toHaveLength(3650);
});

test('whatever the app could not have written is left out', () => {
  const changed = (change: object) => ({ ...full, result: { ...result, ...change } });
  const rubbish = [
    { ...full, at: '<b>now</b>' },
    { at },
    changed({ mode: 'cheat' }),
    changed({ level: 11 }),
    changed({ npm: '97' }),
    changed({ accuracy: 7 }),
    changed({ at: '2020-01-01T00:00:00.000Z' }),
    changed({ excerpt: '"><script>' }),
    { ...full, steps: [[1, [600, 1]]] },
    { ...full, steps: [[1, [60, 'soon']]] },
    { ...full, intervals: { ...full.intervals, melodic: { '<i>': [1, 1] } } },
    { ...full, intervals: { ...full.intervals, melodic: { '1,2': [3, 4] } } },
    // A mistake with nothing to show for it, and one that could not be printed.
    { ...full, intervals: { ...full.intervals, melodic: { '1,2': [4, 3] } } },
    { ...full, intervals: { ...full.intervals, melodic: { '1,2': [4, 3, [60, 35, 62, 29]] } } },
  ];
  for (const one of rubbish) expect(through({ tests: [one, full], settings: {} })!.tests, JSON.stringify(one)).toEqual([full]);
  expect(through({ tests: [], settings: { level: 0, staff: 900, style: 'url(x)', heat: 'hot', listen: false, microphone: 'theirs', other: 1, forecast: false } })!.settings).toEqual({ forecast: false });
});

test('an address that was cut off or made up brings nothing', () => {
  const address = pack({ tests: [full], settings });
  for (const broken of [address.slice(0, -9), '#bring=', '#bring=%%%', '#bring=AAAA']) expect(unpack(broken)).toBeNull();
  for (const other of [{}, { tests: 'none' }, null]) expect(unpack(`#bring=${btoa(strFromU8(deflateSync(strToU8(JSON.stringify(other))), true))}`)).toBeNull();
  expect([hasLuggage(''), hasLuggage('#stats')]).toEqual([false, false]);
});
