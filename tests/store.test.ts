import { beforeEach, expect, test, vi } from 'vitest';
import { addUp } from '../src/core/intervals.ts';

/** A browser's storage, as far as the app uses it. */
const kept = new Map<string, string>();
vi.stubGlobal('innerWidth', 1440);
vi.stubGlobal('localStorage', {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});
const store = await import('../src/store.ts');

const result = { mode: 'speed', level: 3, excerpt: null, at: '2026-12-31T12:00:00.000Z', seconds: 30, npm: 97, accuracy: 96, tempo: null, dynamics: null, total: 96 } as const;

beforeEach(() => kept.clear());

test('starting over deletes all of a player’s progress and none of their settings', () => {
  const settings = { ...store.loadSettings(), style: 'urtext', cents: -12, level: 3 };
  store.saveSettings(settings);
  store.addResult(result);
  store.addSteps(result.at, []);
  store.addIntervals(result.at, { melodic: { '1,2': [3, 3] }, harmonic: {} });
  store.markSeen('some-piece');
  // Scores from before there were two modes.
  kept.set('sightspeed.results.v1', '[{"npm":80}]');
  // Another app on the same address.
  kept.set('something-else', 'theirs');

  store.deleteProgress();

  expect([...kept.keys()].sort()).toEqual(['sightspeed.settings.v2', 'something-else']);
  expect(store.loadSettings()).toEqual(settings);
  expect([store.allResults(), store.pastSteps(), store.pastIntervals(), store.seenExcerpts()]).toEqual([[], [], [], []]);
});

test('a player who starts over can go on straight away', () => {
  store.addResult(result);
  store.deleteProgress();
  store.addResult({ ...result, npm: 60 });
  expect(store.pastResults('speed', 3)).toEqual([{ ...result, npm: 60 }]);
});

test('the totals of earlier Read tests are worked out by the rule of today', () => {
  const read = { ...result, mode: 'read', excerpt: 'some-piece', accuracy: 0.9, tempo: 0.9, dynamics: 0.81, total: 0.83 } as const;
  store.addResult(read);
  store.addResult({ ...read, dynamics: null, total: 0.86 });
  expect(store.pastResults('read', 3).map((r) => r.total)).toEqual([0.87, 0.9]);
  // Speed tests have no total.
  store.addResult({ ...result, total: null });
  expect(store.pastResults('speed', 3).map((r) => r.total)).toEqual([null]);
});

test('no test is ever lost from the count of intervals, however many there are', () => {
  for (let i = 0; i < 1010; i++) store.addIntervals(`test ${i}`, { melodic: { '1,2': [4, 3, [60, 28, 62, 29]] }, harmonic: i % 2 ? {} : { '2,4': [1, 1] } });
  const entries = store.pastIntervals();
  expect(entries).toHaveLength(1001);
  // The first ten are added up in one entry.
  expect(entries.slice(0, 2).map(({ at, tests }) => [at, tests])).toEqual([['test 0', 10], ['test 10', 1]]);
  const { melodic, harmonic } = addUp(entries);
  expect([melodic['1,2']!.slice(0, 2), harmonic['2,4']]).toEqual([[4040, 3030], [505, 505]]);
});

test('tests from elsewhere are put in their place in time, and only once', () => {
  const one = (minute: number, npm: number) => {
    const at = `2026-12-31T12:0${minute}:00.000Z`;
    return { at, result: { ...result, at, npm }, steps: [], intervals: { at, tests: 1, melodic: { '1,2': [1, 1] as [number, number] }, harmonic: {} } };
  };
  store.mergeTests([one(2, 20)]);
  expect(store.mergeTests([one(3, 30), one(1, 10), one(2, 99)])).toBe(true);
  expect(store.allResults().map((r) => r.npm)).toEqual([10, 20, 30]);
  expect([store.pastSteps().length, store.pastIntervals().length]).toEqual([3, 3]);
  expect(store.allTests()).toEqual([one(1, 10), one(2, 20), one(3, 30)]);
  expect(store.mergeTests([one(1, 10)])).toBe(false);
});

test('tests can be dropped one by one, with everything known about them', () => {
  store.addResult(result);
  store.addIntervals(result.at, { melodic: { '1,2': [3, 3] }, harmonic: {} });
  const later = '2026-12-31T13:00:00.000Z';
  store.addResult({ ...result, at: later });
  expect(store.dropTests((t) => t.at === later)).toBe(true);
  expect(store.allTests().map((t) => t.at)).toEqual([result.at]);
  expect(store.pastIntervals()).toHaveLength(1);
  expect(store.dropTests(() => false)).toBe(false);
});
