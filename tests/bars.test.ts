import { expect, test } from 'vitest';
import { METRES, printBars, type Metre, type Section } from '../src/core/bars.ts';
import { read } from '../src/core/phrases.ts';
import { readPage } from './reading.ts';

const metre = (time: string): Metre => METRES.find((m) => `${m.count}/${m.unit}` === time)!;
/** One step to a beat, and "-" for a rest. */
const section = (time: string, steps: string, key = 0): Section => ({ metre: metre(time), key, beats: steps.split(' ').map((s) => (s === '-' ? null : read(s)[0]![0]!)) });
/** What is printed on a stave, bar by bar: the letters of notes with their signs, and the lengths of rests. */
const stave = (mei: string, n: 1 | 2) =>
  mei.match(/<measure.*?<\/measure>/gs)!.map((bar) =>
    [...bar.split('</staff>')[n - 1]!.matchAll(/<(note|rest|mRest)([^>]*)/g)]
      .map(([, kind, about]) => {
        const is = (name: string) => new RegExp(` ${name}="(\\w+)"`).exec(about!)?.[1] ?? '';
        return kind === 'mRest' ? 'whole bar' : kind === 'rest' ? `rest ${is('dur')}${is('dots') && '.'}` : `${is('pname')}${is('accid')}`;
      })
      .join(', '),
  );

test('fills the silence of one hand with a rest for the bar or for half of it', () => {
  const { mei } = printBars([section('6/4', 'C5/ D5/ E5/ /C3 /D3 /E3 F5/ E5/ D5/ C5/ B4/ -')]);
  expect(stave(mei, 1)).toEqual(['c, d, e, rest 2.', 'f, e, d, c, b, rest 4']);
  expect(stave(mei, 2)).toEqual(['rest 2., c, d, e', 'whole bar']);
  const others = printBars([section('5/4', 'C5/ D5/ E5/ /C3 -'), section('4/4', '/C3 /D3 C5/ -')]).mei;
  expect(stave(others, 1)).toEqual(['c, d, e, rest 2', 'rest 2, c, rest 4']);
  expect(stave(others, 2)).toEqual(['rest 2., c, rest 4', 'c, d, rest 2']);
});

test('counts beats and bars across a change of time, and says so where it happens', () => {
  const { mei, notes } = printBars([section('3/4', 'C5/ D5/ -'), section('2/2', 'E5/ F5/ G5/ A5/', -1)]);
  expect(notes.map((n) => [n.midi, n.bar, n.onset])).toEqual([[72, 1, 0], [74, 1, 1], [76, 2, 3], [77, 2, 4], [79, 2, 5], [81, 2, 6]]);
  expect(mei).toContain('<measure n="1" right="dbl">');
  expect(mei).toContain('</measure><scoreDef><keySig sig="1f"/><meterSig count="2" unit="2"/></scoreDef><measure n="2" right="end">');
});

test('says only what changes', () => {
  expect(printBars([section('3/4', 'C5/ D5/ E5/'), section('4/4', 'C5/ D5/ E5/ F5/')]).mei).toContain('<scoreDef><meterSig count="4" unit="4"/></scoreDef>');
  expect(printBars([section('3/4', 'C5/ D5/ E5/'), section('3/4', 'F#5/ G5/ A5/', 1)]).mei).toContain('<scoreDef><keySig sig="1s"/></scoreDef>');
});

test('prints a sign once in a bar, and takes it back in the next', () => {
  const { mei, notes } = printBars([section('3/4', 'F#5/ G5/ F#5/ F5/ E5/ F5/ F5/ D5/ C5/')]);
  expect(stave(mei, 1)).toEqual(['fs, g, f', 'fn, e, f', 'f, d, c']);
  const page = readPage(mei);
  expect(notes.map((n) => page.get(n.id))).toEqual(notes.map((n) => n.midi));
});

test('goes by the key signature that holds in each bar', () => {
  const { mei, notes } = printBars([section('3/4', 'F#5/ C#5/ F5/', 2), section('3/4', 'Bb4/ F5/ F#5/', -1)]);
  expect(stave(mei, 1)).toEqual(['f, c, fn', 'b, f, fs']);
  const page = readPage(mei);
  expect(notes.map((n) => page.get(n.id))).toEqual(notes.map((n) => n.midi));
});
