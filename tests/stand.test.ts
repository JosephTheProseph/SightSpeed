import { beforeEach, expect, test, vi } from 'vitest';

// The browser's memory and window size are asked for as the page loads.
vi.stubGlobal('innerWidth', 1440);
const kept = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
const { nextSheet } = await import('../src/stand.ts');
const { levels, library } = await import('../src/library.ts');
const { addIntervals } = await import('../src/store.ts');
const { idOf } = await import('../src/core/intervals.ts');

beforeEach(() => kept.clear());

test.each(levels)('has something for either mode at level %i', async (level) => {
  const speed = await nextSheet('speed', level, null);
  expect(speed).toMatchObject({ mode: 'speed', level, excerpt: null });
  expect(speed.back).toEqual(speed.groups.map((_, i) => i));
  // Surnames only, and no "I" for Johann Strauss I.
  expect(speed.about).toMatch(/^From \S.*, \d+\u00a0notes$/);
  expect(speed.about).not.toMatch(/ [IVX]+[ ,]/);

  expect(speed.intervals.length).toBeGreaterThan(10);

  const read = await nextSheet('read', level, speed);
  expect(read.excerpt?.level).toBe(level);
  expect(read.about).toContain(read.excerpt!.composer);
  expect(read.back.every((b, i) => b <= i)).toBe(true);
  expect(read.intervals.length).toBeGreaterThan(10);
  const after = await nextSheet('read', level, read);
  expect(after.title === read.title && library.filter((e) => e.level === level).some((e) => e.title !== read.title)).toBe(false);
});

test('Speed mode has phrases to practise what went wrong in the tests before', async () => {
  // By chance, a melodic minor 6th comes up in one test out of three at this level.
  addIntervals('yesterday', { melodic: { '5,8': [12, 3] }, harmonic: {} });
  for (let i = 0; i < 5; i++) {
    const { intervals } = await nextSheet('speed', 5, null);
    expect(intervals.filter((x) => idOf(x) === 'melodic 5,8').length).toBeGreaterThanOrEqual(2);
  }
});
