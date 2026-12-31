import { expect, test } from 'vitest';
import type { ExcerptInfo } from '../src/core/excerpt.ts';
import { nextUp } from '../src/core/order.ts';

const piece = (id: string, title = id, level = 3) => ({ id, title, level, composer: 'Bach' }) as ExcerptInfo;
const first = () => 0;
const last = () => 0.999;

const [a, b, c, a2] = [piece('a', 'Aria'), piece('b'), piece('c'), piece('a2', 'Aria')];
const library = [a, a2, b, c, piece('hard', 'hard', 9)];

test('goes through every other piece at the level before anything comes round again', () => {
  // A small generator with a fixed seed, so that this comes out the same every time.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 100; run++) {
    const seen: string[] = [];
    let at: ExcerptInfo | null = null;
    for (let i = 0; i < 5; i++) {
      const waiting = [a, b, c, a2].filter((e) => !seen.includes(e.id) && e.title !== at?.title);
      at = nextUp(library, 3, at, seen, random);
      if (waiting.length) expect(waiting).toContain(at);
      seen.push(at.id);
    }
    // If the other passage of the last piece is all that is left, one that has been played comes in between.
    expect([...new Set(seen)].sort()).toEqual(['a', 'a2', 'b', 'c']);
  }
});

test('does not give two passages of one piece in a row', () => {
  for (const random of [first, last]) expect(nextUp(library, 3, a, ['b', 'c', 'a'], random).title).not.toBe('Aria');
});

test('brings back what was played longest ago', () => {
  expect(nextUp([a, b, c], 3, a, ['b', 'c', 'a'], first)).toBe(b);
});

test('keeps to the level, however little there is', () => {
  expect(nextUp(library, 9, a, ['hard']).id).toBe('hard');
  expect(nextUp([a, a2], 3, a, ['a', 'a2'])).toBe(a2);
});
