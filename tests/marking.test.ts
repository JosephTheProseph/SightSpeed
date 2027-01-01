import { describe, expect, test } from 'vitest';
import { Follower, type HeardNote } from '../src/core/follower.ts';
import { markPerformance, type Evidence } from '../src/core/marking.ts';
import type { ScoreGroup } from '../src/core/score.ts';
import { played, SCALE, scoreOf } from './helpers.ts';

function mark(groups: ScoreGroup[], heard: HeardNote[], evidence: Evidence = () => 0) {
  const f = new Follower(groups);
  for (const h of heard) f.hear(h);
  f.stop();
  return markPerformance(groups, heard, f.placed(), evidence);
}

describe('markPerformance', () => {
  test('marks a clean performance as all right', () => {
    const { marks, wrong } = mark(scoreOf(...SCALE), played(SCALE));
    expect(marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(wrong).toEqual([]);
  });

  test('marks what was skipped as missed, and what was never reached as unreached', () => {
    const { marks } = mark(scoreOf(...SCALE), played(SCALE).filter((_, i) => i !== 2 && i < 5));
    expect(marks.flat()).toEqual(['hit', 'hit', 'missed', 'hit', 'hit', 'unreached', 'unreached', 'unreached']);
  });

  test('names a wrong note and the one it was played for', () => {
    const heard = played(SCALE);
    heard[3] = { ...heard[3]!, midi: 66 };
    const { marks, wrong } = mark(scoreOf(...SCALE), heard);
    expect(marks[3]).toEqual(['wrong']);
    expect(wrong).toMatchObject([{ midi: 66, group: 3, key: 0 }]);
  });

  test('pairs a wrong note in a chord with the printed note nearest to it', () => {
    const chords = [[48, 64], [50, 57, 65], [52, 67]];
    const heard = played(chords).filter((h) => h.midi !== 57 && h.midi !== 65);
    heard.splice(3, 0, { time: 1.51, midi: 66, confidence: 0.95 });
    const { marks, wrong } = mark(scoreOf(...chords), heard);
    expect(marks[1]).toEqual(['hit', 'missed', 'wrong']);
    expect(wrong).toMatchObject([{ midi: 66, group: 1, key: 2 }]);
  });

  test('takes a wrong note that was put right as a first try at the right one', () => {
    const heard = played(SCALE);
    for (const h of heard.slice(3)) h.time += 0.5;
    heard.splice(3, 0, { time: 2.5, midi: 66, confidence: 0.95 });
    const { marks, wrong } = mark(scoreOf(...SCALE), heard);
    expect(marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(wrong).toMatchObject([{ midi: 66, group: 3, key: null }]);
  });

  test('puts a wrong note with the chord it was struck in, though it may be heard a moment before', () => {
    const chords = [[48, 64], [50, 65], [52, 67]];
    const heard = played(chords);
    heard.splice(2, 0, { time: heard[2]!.time - 0.03, midi: 66, confidence: 0.95 });
    expect(mark(scoreOf(...chords), heard).wrong).toMatchObject([{ midi: 66, group: 1 }]);
    // The same with the 65 left out: 66 was played for it.
    expect(mark(scoreOf(...chords), heard.filter((h) => h.midi !== 65)).wrong).toMatchObject([{ midi: 66, group: 1 }]);
  });

  test('gives a faint chord note the benefit of the doubt only if there was some sound of it', () => {
    const groups = scoreOf([48], [48, 55, 64], [50]);
    const heard = played([[48], [48, 64], [50]]);
    expect(mark(groups, heard, (midi) => (midi === 55 ? 0.06 : 0)).marks[1]).toEqual(['hit', 'hit', 'hit']);
    expect(mark(groups, heard, () => 0.01).marks[1]).toEqual(['hit', 'missed', 'hit']);
  });

  test('trusts a repeated chord note on less evidence than a new one', () => {
    const groups = scoreOf([48, 55, 64], [48, 55, 64], [50, 57, 65]);
    const heard = played([[48, 55, 64], [48, 64], [50, 65]]);
    const { marks } = mark(groups, heard, () => 0.01);
    expect(marks[1]).toEqual(['hit', 'hit', 'hit']);
    expect(marks[2]).toEqual(['hit', 'missed', 'hit']);
  });

  test('finds a single note that was too faint to be picked out', () => {
    const heard = played(SCALE).filter((_, i) => i !== 3);
    const faint: Evidence = (midi, from, to) => (midi === 65 && from < 2.5 && to > 2.5 ? 0.03 : 0.001);
    expect(mark(scoreOf(...SCALE), heard, faint).marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(mark(scoreOf(...SCALE), heard, () => 0.001).marks[3]).toEqual(['missed']);
  });

  test('does not give a note the benefit of the doubt when the key beside it was played instead', () => {
    const heard = played(SCALE);
    const faint: Evidence = (midi, from, to) => (midi === 65 && from < 2.5 && to > 2.5 ? 0.1 : 0);
    expect(mark(scoreOf(...SCALE), heard.filter((_, i) => i !== 3), faint).marks[3]).toEqual(['hit']);
    heard[3] = { ...heard[3]!, midi: 66 };
    expect(mark(scoreOf(...SCALE), heard, faint).marks[3]).toEqual(['wrong']);
  });

  test('accepts two hands that are not quite together', () => {
    const run = [[48], [72], [52], [74], [55], [76]];
    const heard = played(run, 0.08);
    // The left hand's E comes just after the right hand's D instead of just before it.
    heard[2] = { ...heard[2]!, time: heard[3]!.time + 0.03 };
    heard.sort((a, b) => a.time - b.time);
    const { marks, wrong } = mark(scoreOf(...run), heard);
    expect(marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(wrong).toEqual([]);
  });

  test('does not let the next strike of a key stand in for a missed one', () => {
    const groups = scoreOf([48, 60], [48, 60], [50, 62]);
    const heard = played([[48], [48, 60], [50, 62]], 0.25);
    const evidence: Evidence = (midi, from, to) => (midi === 60 && from <= 1.26 && to >= 1.24 ? 0.9 : 0);
    expect(mark(groups, heard, evidence).marks[0]).toEqual(['hit', 'missed']);
  });

  test('ignores overtones, repeated notes and quiet noises', () => {
    const heard = played(SCALE);
    heard.splice(1, 0, { time: 1.01, midi: 72, confidence: 0.7 }, { time: 1.2, midi: 60, confidence: 0.9 }, { time: 1.3, midi: 59, confidence: 0.6 });
    expect(mark(scoreOf(...SCALE), heard).wrong).toEqual([]);
  });

  test('blames the player for a ringing string or a far-off sound only when it is clear', () => {
    const [ringing, far] = [60, 47];
    const wrong = (midi: number, confidence: number) => {
      const heard = played(SCALE);
      heard.splice(3, 0, { time: heard[2]!.time + 0.2, midi, confidence });
      return mark(scoreOf(...SCALE), heard).wrong.map((w) => w.midi);
    };
    expect([wrong(ringing, 0.8), wrong(far, 0.8)]).toEqual([[], []]);
    expect([wrong(ringing, 0.9), wrong(far, 0.9)]).toEqual([[ringing], [far]]);
    expect(wrong(66, 0.8)).toEqual([66]);
  });

  test('takes a key too low for the microphone as played when the rest of its chord was heard', () => {
    const [low, next] = [23, 27];
    const groups = scoreOf([low, 42, 59], [next, 42, 61], [35, 62]);
    const without = (...midis: number[]) => played([[low, 42, 59], [next, 42, 61], [35, 62]]).filter((h) => !midis.includes(h.midi));
    expect(mark(groups, without(low)).marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(mark(groups, without(next)).marks[1]).toEqual(['missed', 'hit', 'hit']);
    // Not when the key beside it was played instead, whether it was named or only faint.
    const beside = without(low);
    beside.splice(0, 0, { time: 1, midi: low + 1, confidence: 0.95 });
    expect(mark(groups, beside).marks[0]).toEqual(['wrong', 'hit', 'hit']);
    expect(mark(groups, without(low), (midi, _, to) => (midi === low + 1 && to < 1.4 ? 0.3 : 0)).marks[0]).toEqual(['missed', 'hit', 'hit']);
  });

  test('still misses such a low key when nothing of its chord was heard', () => {
    const groups = scoreOf([35], [23], [47], [24, 48], [50]);
    const heard = played([[35], [23], [47], [24, 48], [50]]);
    expect(mark(groups, heard.filter((h) => ![23, 24, 48].includes(h.midi))).marks.flat()).toEqual(['hit', 'missed', 'hit', 'missed', 'missed', 'hit']);
  });

  test('misses such a low key as well when the left hand is silent', () => {
    const chords = [[30, 59], [23, 62], [30, 66], [23, 67], [30, 71]];
    const without = (...midis: number[]) => mark(scoreOf(...chords), played(chords).filter((h) => !midis.includes(h.midi))).marks.map((m) => m[0]);
    expect(without(23)).toEqual(['hit', 'hit', 'hit', 'hit', 'hit']);
    expect(without(23, 30)).toEqual(['missed', 'missed', 'missed', 'missed', 'missed']);
    // One slip is not silence.
    expect(mark(scoreOf(...chords), played(chords).filter((h, i) => h.midi !== 23 && i !== 4)).marks.map((m) => m[0])).toEqual(['hit', 'hit', 'missed', 'hit', 'hit']);
  });

  test('does not take the overtones of such a low key for wrong notes unless they are clear', () => {
    const wrong = (low: number, confidence: number) => {
      const chords = [[low + 12, 59], [low, 62], [low + 7, 66]];
      const heard = played(chords).filter((h) => h.midi !== low);
      heard.splice(heard.findIndex((h) => h.midi === 62), 0, { time: 1.51, midi: 63, confidence });
      return mark(scoreOf(...chords), heard).wrong.map((w) => w.midi);
    };
    expect([wrong(26, 0.8), wrong(26, 0.9)]).toEqual([[], [63]]);
    expect(wrong(38, 0.8)).toEqual([63]);
  });

  test('lets ornaments add notes', () => {
    const groups = scoreOf(...SCALE);
    groups[3]!.ornaments = [64, 67];
    const heard = played(SCALE);
    heard.splice(4, 0, { time: 2.6, midi: 67, confidence: 0.9 }, { time: 2.7, midi: 65, confidence: 0.9 });
    const { marks, wrong } = mark(groups, heard);
    expect(marks.flat().every((m) => m === 'hit')).toBe(true);
    expect(wrong).toEqual([]);
  });
});
