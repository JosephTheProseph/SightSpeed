import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { barsOf, Downbeats } from '../src/core/downbeats.ts';
import { groupsOf, type Excerpt, type ExcerptInfo } from '../src/core/excerpt.ts';
import type { Tempo } from '../src/core/expression.ts';

const open = (id: string) => JSON.parse(readFileSync(`src/excerpts/${id}.json`, 'utf8')) as Excerpt;
const ids = (JSON.parse(readFileSync('src/excerpts/index.json', 'utf8')) as ExcerptInfo[]).map((e) => e.id);

describe('The bars of an excerpt', () => {
  test.each([
    ['ode-to-joy', [0, 4, 8]],
    // One beat is a dotted minim.
    ['blue-danube', [0, 1, 2]],
    // 5/4 and 6/4 in turn, and it does begin with a whole bar.
    ['promenade', [0, 5, 11, 16, 22]],
  ])('%s', (id, first) => {
    expect(barsOf(open(id)).slice(0, first.length).map((b) => b.first)).toEqual(first);
  });

  test('begin before the first note if that is an upbeat', () => {
    expect(barsOf(open('happy-farmer')).slice(0, 2)).toEqual([
      { onset: -3.5, beats: 4, beat: 1, first: 0 },
      { onset: 0.5, beats: 4, beat: 1, first: 4 },
    ]);
  });

  test('go on across a repeat sign in the middle of one', () => {
    const { bars } = open('haydn-minuet-g');
    expect([bars[8], bars[9], bars[10]]).toEqual([22, 24, 25]);
    const around = barsOf(open('haydn-minuet-g')).filter((b) => b.onset >= 19 && b.onset <= 25);
    expect(around.map((b) => [b.onset, b.beats])).toEqual([[19, 3], [22, 3], [25, 3]]);
  });

  test('follow one another without a gap in all excerpts, and have a whole number of beats', () => {
    for (const id of ids) {
      const excerpt = open(id);
      const bars = barsOf(excerpt);
      bars.slice(1).forEach((b, i) => {
        const before = bars[i]!;
        expect([id, b.onset, b.first]).toEqual([id, expect.closeTo(before.onset + before.beats * before.beat, 5), before.first + before.beats]);
      });
      // All printed bar lines are first beats but the one before an upbeat and a few repeat signs.
      const others = excerpt.bars.slice(0, -1).filter((at) => !bars.some((b) => Math.abs(b.onset - at) < 0.001));
      const split = ['haydn-minuet-g', 'wild-horseman', 'mozart-sonata-c-rondo'].includes(id);
      expect(others.filter((at) => at > 0), id).toHaveLength(split ? 1 : 0);
    }
  });
});

describe('The accent', () => {
  /** Crotchets in 4/4, or something else. Played at 1 they come with the ticks. */
  const score = (count = 4, { from = 0, notes = 40, tempo = [{ onset: 0, beat: 1, bpm: 60 }] as Tempo[] } = {}) => {
    const bars = Array.from({ length: 20 }, (_, i) => Math.max(0, i * count - from)).filter((at, i) => i === 0 || at > 0);
    const mei = `<meterSig count="${count}" unit="4"/>${'<measure/>'.repeat(bars.length - 1)}`;
    return new Downbeats(Array.from({ length: notes }, (_, i) => ({ onset: i, bar: 1, keys: [] })), { mei, bars, tempo });
  };
  /** The ticks with an accent among the first so many. */
  const accents = (d: Downbeats, until: number, from = 0) => Array.from({ length: until - from }, (_, i) => from + i).filter((tick) => d.placeOf(tick).beat === 0);
  /** Hears note after note. */
  const play = (d: Downbeats, ...ticks: number[]) => ticks.forEach((_, i) => d.follow(ticks.slice(0, i + 1)));
  const steady = (from: number, notes: number, pace = 1) => Array.from({ length: notes }, (_, i) => from + i / pace);

  test('begins each bar from the first tick on', () => {
    expect(accents(score(), 13)).toEqual([0, 4, 8, 12]);
    expect(accents(score(3), 10)).toEqual([0, 3, 6, 9]);
    expect(score().placeOf(6)).toEqual({ beat: 2, beats: 4 });
  });

  test('stays where it is for a player who comes in with it', () => {
    const d = score();
    play(d, ...steady(8.1, 12));
    expect(accents(d, 20)).toEqual([0, 4, 8, 12, 16]);
  });

  test('goes to the first note of a player who comes in somewhere else', () => {
    const d = score();
    play(d, 6.2);
    expect(accents(d, 16, 6)).toEqual([6, 10, 14]);
  });

  test('comes after an upbeat', () => {
    const d = score(4, { from: 3 });
    play(d, 7);
    expect(accents(d, 17, 7)).toEqual([8, 12, 16]);
  });

  test('moves with a player who has lost two beats, once they have been back in time for a bar', () => {
    const d = score();
    const before = steady(8, 6);
    const after = steady(before.at(-1)! + 3, 20);
    play(d, ...before, ...after.slice(0, 4));
    expect(d.placeOf(20).beat).toBe(0);
    play(d, ...before, ...after.slice(0, 5));
    // The third bar began with the third note after the stop.
    expect(after[2]).toBe(18);
    expect(accents(d, 31, 20)).toEqual([22, 26, 30]);
  });

  test('moves with one who goes back a bar', () => {
    const d = score();
    play(d, ...steady(0, 7));
    // Strikes the notes from the fourth on again, from tick 8 on.
    const again = [0, 1, 2, 3, ...steady(8.5, 6)];
    for (let i = 5; i <= again.length; i++) d.follow([...again.slice(0, i), ...steady(0, 7).slice(i)]);
    expect(accents(d, 20, 10)).toEqual([13, 17]);
  });

  test.each([0.6, 0.9, 1.1, 1.5])('does not move about for a player at %f times the tempo', (pace) => {
    const d = score();
    play(d, ...steady(0, 40, pace));
    expect(accents(d, 41, 20)).toEqual([20, 24, 28, 32, 36, 40]);
  });

  test('puts up with uneven playing', () => {
    const d = score();
    play(d, ...steady(4, 40).map((t, i) => t + 0.3 * Math.sin(i * 2.3)));
    expect(accents(d, 41, 20)).toEqual([20, 24, 28, 32, 36, 40]);
  });

  test('goes by the next start after one that was none', () => {
    const d = score();
    play(d, 5);
    d.follow([null]);
    expect(accents(d, 14, 5)).toEqual([5, 9, 13]);
    play(d, 7);
    expect(accents(d, 16, 7)).toEqual([7, 11, 15]);
  });

  test('starts afresh with a new tempo', () => {
    const d = score(4, { tempo: [{ onset: 0, beat: 1, bpm: 60 }, { onset: 8, beat: 1, bpm: 120 }] });
    play(d, ...steady(0, 8), 9);
    expect(accents(d, 18, 9)).toEqual([9, 13, 17]);
  });

  test('follows the time signature where it changes', () => {
    const excerpt = open('promenade');
    const d = new Downbeats(groupsOf(excerpt), excerpt);
    expect(accents(d, 16)).toEqual([0, 5, 10, 15]);
    d.follow([10]);
    expect(accents(d, 33, 10)).toEqual([10, 15, 21, 26, 32]);
  });
});
