import { expect, test } from 'vitest';
import { moved, phrasesIn, read, type Step } from '../src/core/phrases.ts';

const keysOf = (beats: Step[][]) => beats.flat().map((step) => step.map((hand) => hand.map((n) => n.midi)));

test('finds what one hand plays over whatever the other does, and what both play together', () => {
  const beats = read('C5/C3 D5/ E5/E3 F5/F3');
  const phrases = (staves: 0 | 1 | 'both', length: number) => phrasesIn(beats, staves, length, 3).map((p) => p.map((step) => step.flat().map((n) => n.midi).join('+')).join(' '));
  expect(phrases(0, 3)).toEqual(['72 74 76', '74 76 77']);
  expect(phrases(1, 3)).toEqual(['48 52 53']);
  expect(phrases('both', 2)).toEqual(['76+52 77+53']);
});

test('moves a piece to another key, with each hand in the octave where it is easiest to read', () => {
  const inC = read('C4/C3+G3 E4/ F4/B2 G4/');
  // A fifth up for the right hand and a fourth down for the left, for both of them stay on their staves that way.
  expect(keysOf(moved(inC, 1))).toEqual([[[67], [43, 50]], [[71], []], [[72], [42]], [[74], []]]);
  expect(keysOf(moved(inC, -1))).toEqual([[[65], [41, 48]], [[69], []], [[70], [40]], [[72], []]]);
  // The leading note is F sharp in G, and the fourth is B flat in F.
  expect(moved(inC, 1)[2]![0]![1][0]).toMatchObject({ alter: 1 });
  expect(moved(inC, -1)[2]![0]![0][0]).toMatchObject({ alter: -1 });
});

test('leaves a piece alone that is in the right key, however many lines it needs', () => {
  const low = read('A3/E2 G3/D2');
  expect(moved(low, 0)).toEqual(low);
});
