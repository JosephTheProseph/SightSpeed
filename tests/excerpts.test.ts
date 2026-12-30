import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { groupsOf, type Excerpt, type ExcerptInfo } from '../src/core/excerpt.ts';

const index = JSON.parse(readFileSync('src/excerpts/index.json', 'utf8')) as ExcerptInfo[];

test('there is something to play at every level', () => {
  expect([...new Set(index.map((e) => e.level))].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

describe.each(index)('$title ($id)', (info) => {
  const excerpt = JSON.parse(readFileSync(`src/excerpts/${info.id}.json`, 'utf8')) as Excerpt;
  const groups = groupsOf(excerpt);

  test('is described properly', () => {
    expect(info.title && info.composer).toBeTruthy();
    expect(info.source).toMatch(/public domain/i);
    expect(info.keys).toBe(groups.reduce((n, g) => n + g.keys.length, 0));
  });

  test('has a playable list of notes that matches its engraving', () => {
    const ids = new Set(Array.from(excerpt.mei.matchAll(/xml:id="([^"]+)"/g), (m) => m[1]));
    expect(excerpt.notes.every((n) => ids.has(n.id))).toBe(true);
    expect(excerpt.notes.every((n) => n.midi >= 21 && n.midi <= 108)).toBe(true);
    expect(groups[0]!.onset).toBe(0);
    expect(groups.every((g, i) => i === 0 || g.onset > groups[i - 1]!.onset)).toBe(true);
    // More than ten keys at once would mean two parts have been merged by mistake.
    expect(Math.max(...groups.map((g) => g.keys.length))).toBeLessThanOrEqual(10);
  });
});
