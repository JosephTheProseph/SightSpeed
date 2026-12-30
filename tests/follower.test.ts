import { describe, expect, test } from 'vitest';
import { Follower, type HeardNote } from '../src/core/follower.ts';
import { played, SCALE, scoreOf } from './helpers.ts';

/** Which group each heard note was placed in; notes left out of the score are dropped. */
function follow(beats: number[][], heard: HeardNote[], stop = true): number[] {
  const f = new Follower(scoreOf(...beats));
  for (const h of heard) f.hear(h);
  if (stop) f.stop();
  return f.placed().map((p) => p.group);
}

describe('Follower', () => {
  test.each([0.06, 0.5, 4])('follows at any speed (%s seconds a note)', (beat) => {
    expect(follow(SCALE, played(SCALE, beat))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('follows a player who changes speed and stops to think', () => {
    const times = [0, 0.2, 0.4, 3, 3.1, 3.2, 9, 9.5];
    expect(follow(SCALE, SCALE.map(([midi], i) => ({ time: times[i]!, midi: midi!, confidence: 0.9 })))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('takes the notes of a chord in any order', () => {
    const chords = [[48, 52, 55], [47, 50, 55], [48, 52, 55]];
    const heard = played(chords.map((c) => [...c].reverse()));
    expect(follow(chords, heard)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  });

  test('carries on past skipped notes', () => {
    expect(follow(SCALE, played(SCALE).filter((_, i) => i !== 2 && i !== 3))).toEqual([0, 1, 4, 5, 6, 7]);
  });

  test('carries on past wrong notes', () => {
    const heard = played(SCALE);
    heard[3] = { ...heard[3]!, midi: 66 };
    expect(follow(SCALE, heard)).toEqual([0, 1, 2, 4, 5, 6, 7]);
  });

  test('knows which of several repeated notes a wrong one replaced', () => {
    const gallop = [[55], [55], [55], [55], [55], [55], [55], [55], [60], [62]];
    const heard = played(gallop);
    heard[2] = { ...heard[2]!, midi: 53 };
    heard[5] = { ...heard[5]!, midi: 57 };
    expect(follow(gallop, heard)).toEqual([0, 1, 3, 4, 6, 7, 8, 9]);
  });

  test('gives a player who soon gives up what they did play', () => {
    const long = Array.from({ length: 60 }, (_, i) => [60 + (i % 12)]);
    expect(follow(long, played(long.slice(0, 5)))).toEqual([0, 1, 2, 3, 4]);
  });

  test('does not take a noise before the start for a wrong first note', () => {
    const gallop = [[55], [55], [55], [55], [55], [55], [55], [55], [60], [62]];
    const heard = played(gallop);
    heard[2] = { ...heard[2]!, midi: 53 };
    heard[5] = { ...heard[5]!, midi: 57 };
    heard.unshift({ time: 0.4, midi: 22, confidence: 0.8 });
    expect(follow(gallop, heard)).toEqual([0, 1, 3, 4, 6, 7, 8, 9]);
  });

  test('goes back with a player who tries a passage again', () => {
    const again = [...SCALE.slice(0, 5), ...SCALE.slice(2)];
    expect(follow(SCALE, played(again))).toEqual([0, 1, 2, 3, 4, 2, 3, 4, 5, 6, 7]);
  });

  test('is not thrown by a stray sound that matches a note further on', () => {
    const heard = played(SCALE);
    heard.splice(2, 0, { time: 1.8, midi: 71, confidence: 0.6 });
    expect(follow(SCALE, heard)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('keeps its place when a bar is printed twice', () => {
    const bar = [[60], [64], [67], [64]];
    expect(follow([...bar, ...bar, ...bar], played([...bar, ...bar, ...bar]))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  test('is not thrown back by overtones that sound like an earlier bar', () => {
    const octaves = Array.from({ length: 8 }, () => [56, 68]);
    const single = Array.from({ length: 8 }, () => [56]);
    const f = new Follower(scoreOf(...octaves, [52, 59], [51, 58], ...single));
    const positions = played([...octaves, [52, 59], [51, 58], ...single]).flatMap((h) => {
      f.hear(h);
      // Late in the piece, every low note sounds as if its octave had been struck too.
      if (h.time > 6) f.hear({ ...h, midi: h.midi + 12, confidence: 0.5 });
      return f.position;
    });
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(f.finished).toBe(true);
  });

  test('waits through a long trill, even on the very first note', () => {
    const beats = [[60], [67], [65], [64], [72]];
    const score = scoreOf(...beats);
    score[0]!.ornaments = [58, 59, 60, 61, 62];
    const f = new Follower(score);
    for (let i = 0; i < 20; i++) f.hear({ time: 1 + i * 0.1, midi: i % 2 ? 62 : 60, confidence: 0.9 });
    expect(f.position).toBe(0);
    for (const h of played(beats.slice(1))) f.hear({ ...h, time: h.time + 2 });
    expect(f.placed().map((p) => p.group)).toEqual([0, 1, 2, 3, 4]);
    expect(f.placed()[0]!.heard.time).toBe(1);
  });

  test('counts one key press for one repeated note', () => {
    const same = [[60], [60], [60], [60]];
    expect(follow(same, played(same).slice(0, 2), false)).toEqual([0, 1]);
  });

  test('knows when the end has been reached', () => {
    const f = new Follower(scoreOf(...SCALE, [48, 55, 64]));
    const heard = played([...SCALE, [48, 55, 64]]);
    for (const h of heard.slice(0, -1)) f.hear(h);
    expect(f.position).toBe(8);
    expect(f.finished).toBe(false);
    f.hear(heard.at(-1)!);
    expect(f.finished).toBe(true);
  });
});
