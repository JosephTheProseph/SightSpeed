import { expect, test, vi } from 'vitest';

// The browser's memory and window size are asked for as the page loads.
vi.stubGlobal('innerWidth', 1440);
const { nextSheet } = await import('../src/stand.ts');
const { levels, library } = await import('../src/library.ts');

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
