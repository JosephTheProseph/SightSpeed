import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { aBarBack, groupsOf, type Excerpt, type ExcerptInfo } from '../src/core/excerpt.ts';
import { tempoScore } from '../src/core/expression.ts';
import { KEYS } from '../src/core/picker.ts';
import { Take } from '../src/core/take.ts';
import { FRAME, framesOf } from './helpers.ts';
import { readPage } from './reading.ts';

/** An ordinary pace, in notes per minute. */
const NPM = 200;
const index = JSON.parse(readFileSync('src/excerpts/index.json', 'utf8')) as ExcerptInfo[];

test('there is plenty to play at every level', () => {
  for (let level = 1; level <= 10; level++) expect(index.filter((e) => e.level === level).length, `level ${level}`).toBeGreaterThanOrEqual(20);
});

test('every excerpt has an id and a description of its own', () => {
  expect(new Set(index.map((e) => e.id)).size).toBe(index.length);
  expect(new Set(index.map((e) => [e.composer, e.title, e.part].join())).size).toBe(index.length);
});

test('grace notes may sound a little before the note they lead to, and trills for as long as theirs lasts', () => {
  const notes = [0, 0.25, 0.5, 0.75, 1, 2].map((onset, i) => ({ id: `n${i}`, midi: 60 + i, onset, bar: 1 }));
  const lent = (from: number, to: number) => groupsOf({ notes, ornaments: [{ from, to, midi: [80] }] }).filter((g) => g.ornaments).map((g) => g.onset);
  expect(lent(0.75, 0.75)).toEqual([0.5, 0.75]);
  expect(lent(0.5, 1)).toEqual([0.5, 0.75]);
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

  test('asks for the notes that are printed', () => {
    const read = readPage(excerpt.mei);
    expect(excerpt.notes.filter((n) => read.get(n.id) !== n.midi).map((n) => `bar ${n.bar}: reads ${read.get(n.id)}, asks for ${n.midi}`)).toEqual([]);
  });

  test('has bar lines, a tempo and dynamics from the first note to the end', () => {
    const { mei, bars, tempo, dynamics } = excerpt;
    const last = groups.at(-1)!.onset;
    const inOrder = (at: number[]) => at.every((x, i) => i === 0 || x >= at[i - 1]!);
    expect(bars.length).toBe(mei.match(/<measure /g)!.length + 1);
    expect(inOrder(bars) && bars[0]! <= 0 && bars.at(-1)! > last).toBe(true);
    expect(mei.match(/<tempo /g)!.length).toBe(tempo.length);
    expect(tempo[0]!.onset === 0 && tempo.every((t) => t.onset < last && t.bpm >= 20 && t.bpm <= 200)).toBe(true);
    expect(mei).toContain('<dynam ');
    expect(dynamics[0]![0]).toBe(0);
    expect(inOrder(dynamics.map(([at]) => at)) && dynamics.every(([at, level]) => at <= bars.at(-1)! && level >= 0 && level <= 7)).toBe(true);
    // Playing it exactly as marked is worth full marks.
    let time = 0;
    const times = groups.map((g, i) => {
      const { beat, bpm } = tempo.findLast((t) => t.onset < g.onset || i === 0)!;
      return (time += ((g.onset - (groups[i - 1]?.onset ?? 0)) / beat) * (60 / bpm));
    });
    expect(tempoScore(groups, times, bars, tempo)!.accuracy).toBeCloseTo(1);
  });

  test('never lets the player go back more than a bar', () => {
    const back = aBarBack(groups, excerpt.bars);
    const longest = Math.max(...excerpt.bars.slice(1).map((b, i) => b - excerpt.bars[i]!));
    expect(back.every((b, i) => b <= i && groups[i]!.onset - groups[b]!.onset <= longest + 0.01)).toBe(true);
  });

  test('gives full marks to someone who plays every note', () => {
    const beat = (info.keys * 60) / NPM / groups.at(-1)!.onset;
    let time = 1;
    const notes = groups.flatMap((g, i) => {
      if (i) time = Math.max(time + 0.1, 1 + g.onset * beat);
      return g.keys.map((k) => ({ time, midi: k.midi, confidence: 0.95 }));
    });
    const take = new Take(groups, FRAME);
    const frames = framesOf(notes, time + 2);
    for (let i = 0; i < frames.length && !take.done; i += 2 * KEYS) take.push(frames.subarray(i, i + 2 * KEYS));
    expect(take.done).toBe(true);
    expect(take.finish()).toMatchObject({ correct: info.keys, missed: 0, wrong: [], complete: true });
  });
});
