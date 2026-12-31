import { beforeEach, expect, test, vi } from 'vitest';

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
  store.markSeen('some-piece');
  // Scores from before there were two modes.
  kept.set('sightspeed.results.v1', '[{"npm":80}]');
  // Another app on the same address.
  kept.set('something-else', 'theirs');

  store.deleteProgress();

  expect([...kept.keys()].sort()).toEqual(['sightspeed.settings.v2', 'something-else']);
  expect(store.loadSettings()).toEqual(settings);
  expect([store.allResults(), store.pastSteps(), store.seenExcerpts()]).toEqual([[], [], []]);
});

test('a player who starts over can go on straight away', () => {
  store.addResult(result);
  store.deleteProgress();
  store.addResult({ ...result, npm: 60 });
  expect(store.pastResults('speed', 3)).toEqual([{ ...result, npm: 60 }]);
});
