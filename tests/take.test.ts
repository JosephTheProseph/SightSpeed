import { describe, expect, test } from 'vitest';
import type { Marking } from '../src/core/marking.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from '../src/core/picker.ts';
import { summarise, Take } from '../src/core/take.ts';
import { FRAME, framesOf, played, risesOf, SCALE, scoreOf } from './helpers.ts';

describe('NotePicker', () => {
  test('reports one note per peak', () => {
    const picker = new NotePicker(FRAME);
    const frames = framesOf([{ time: 0.32, midi: 60, confidence: 0.9 }, { time: 0.48, midi: 60, confidence: 0.8 }, { time: 0.48, midi: 21, confidence: 0.5 }], 1);
    const out = [];
    for (let i = 0; i < frames.length; i += KEYS) out.push(...picker.push(frames.subarray(i, i + KEYS)));
    expect(out.map((n) => [n.midi, Math.round(n.time * 100) / 100])).toEqual([[60, 0.32], [21, 0.48], [60, 0.48]]);
  });
});

describe('Take', () => {
  test('measures notes per minute between the first and last notes', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf(played(SCALE, 0.5), 6));
    expect(take.done).toBe(true);
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, total: 8, accuracy: 1, complete: true });
    expect(r.seconds).toBeCloseTo(3.5, 1);
    expect(r.npm).toBeCloseTo((8 * 60) / 3.5, -1);
  });

  test('starts the clock on the first note of the piece, not on noise before it', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf([{ time: 0.3, midi: 40, confidence: 0.3 }], 0.8));
    expect(take.startedAt).toBeNull();
    take.push(framesOf(played(SCALE), 6));
    expect(take.startedAt).toBeCloseTo(1.8, 1);
  });

  test('is not done while there is more to play', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf(played(SCALE.slice(0, 5)), 10));
    expect(take.done).toBe(false);
    expect(take.silence).toBeGreaterThan(5);
    expect(take.finish().complete).toBe(false);
  });

  test('waits for the long notes at the end of a slow performance', () => {
    const groups = scoreOf(...SCALE);
    groups[7]!.onset = 10;
    const slow = played(SCALE, 2);
    slow[7] = { ...slow[7]!, time: slow[6]!.time + 8 };
    const take = new Take(groups, FRAME);
    const frames = framesOf(slow, 24);
    for (let i = 0; i < frames.length && !take.done; i += KEYS) take.push(frames.subarray(i, i + KEYS));
    expect(take.finish()).toMatchObject({ correct: 8, complete: true });
  });

  test('finishes soon after a wrong last note, and counts it as a mistake', () => {
    const heard = played(SCALE);
    heard[7] = { ...heard[7]!, midi: 74 };
    const take = new Take(scoreOf(...SCALE), FRAME);
    const frames = framesOf(heard, 9);
    for (let i = 0; i < frames.length && !take.done; i += KEYS) take.push(frames.subarray(i, i + KEYS));
    expect(take.now - heard[7]!.time).toBeGreaterThan(1);
    expect(take.now - heard[7]!.time).toBeLessThan(2);
    expect(take.finish()).toMatchObject({ correct: 7, accuracy: 7 / 8, complete: true });
  });

  test('gives a player time to find the last note, and finishes without it if it never comes', () => {
    const heard = played(SCALE.slice(0, 7));
    const take = new Take(scoreOf(...SCALE), FRAME);
    const frames = framesOf(heard, 9);
    for (let i = 0; i < frames.length && !take.done; i += KEYS) take.push(frames.subarray(i, i + KEYS));
    expect(take.now - heard[6]!.time).toBeGreaterThan(4);
    expect(take.done).toBe(true);
    expect(take.finish()).toMatchObject({ correct: 7, missed: 1, complete: true });
  });

  test('does not mistake a note dying away for the same note played again', () => {
    const score = [[60], [60], [64], [65], [67]];
    const heard = played(score).filter((_, i) => i !== 1);
    const frames = framesOf(heard, 4);
    const struck = Math.round(heard[0]!.time / FRAME);
    for (let d = 1; d < 10; d++) frames[(struck + d) * KEYS + 60 - LOWEST_MIDI] = 0.9 * 0.7 ** d;
    const take = new Take(scoreOf(...score), FRAME);
    take.push(frames);
    expect(take.finish().marks.flat()).toEqual(['hit', 'missed', 'hit', 'hit', 'hit']);
  });

  test('forgives a player who goes back a little, but keeps the clock running', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const again = [...SCALE.slice(0, 4), [66], ...SCALE.slice(2)];
    take.push(framesOf(played(again), 8));
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, complete: true });
    expect(r.wrong.map((w) => w.midi)).toEqual([66]);
    expect(r.seconds).toBeCloseTo((again.length - 1) * 0.5, 1);
  });

  test('starts afresh when the player goes back to the beginning', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const again = [...SCALE.slice(0, 3), [66], ...SCALE];
    take.push(framesOf(played(again), 8));
    expect(take.startedAt).toBeCloseTo(1 + 4 * 0.5, 1);
    const r = take.finish();
    expect(r).toMatchObject({ correct: 8, missed: 0, accuracy: 1, complete: true });
    expect(r.seconds).toBeCloseTo(3.5, 1);
  });

  test('shows the note being played as still open', () => {
    const take = new Take(scoreOf([60], [48, 64], [62]), FRAME);
    take.push(framesOf(played([[60], [48]]), 1.8));
    expect(take.live().marks).toEqual([['hit'], ['hit', 'unreached'], ['unreached']]);
    expect(take.marker).toBe(1);
  });

  test('says that a note was missed once the player has moved on from it', () => {
    const take = new Take(scoreOf([60], [48, 64], [62], [65]), FRAME);
    const heard = played([[60], [48], [62]]);
    take.push(framesOf(heard, 2.1));
    expect(take.live().marks[1]).toEqual(['hit', 'unreached']);
    take.push(framesOf([], 0.4));
    expect(take.live().marks).toEqual([['hit'], ['hit', 'missed'], ['hit'], ['unreached']]);
  });

  test('shows a wrong note at once, on the note it was played for', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf([...played(SCALE.slice(0, 2)), { time: 2, midi: 66, confidence: 0.95 }], 2.3));
    const { marks, wrong } = take.live();
    expect(wrong).toMatchObject([{ midi: 66, group: 2, key: 0 }]);
    expect(marks.flat().slice(0, 4)).toEqual(['hit', 'hit', 'wrong', 'unreached']);
    expect(take.marker).toBe(2);
    // The player puts it right.
    take.push(framesOf([{ time: 0.4, midi: 64, confidence: 0.95 }], 0.6));
    expect(take.live().marks.flat().slice(0, 4)).toEqual(['hit', 'hit', 'hit', 'unreached']);
  });

  test('stays put while a string rings on, however much it sounds like the next note', () => {
    const score = scoreOf([60], [60], [60], [62]);
    const struck = played([[60]]);
    const echoes = [{ time: 1.6, midi: 60, confidence: 0.2 }, { time: 3, midi: 60, confidence: 0.45 }];
    const take = new Take(score, FRAME);
    take.push(framesOf([...struck, ...echoes], 4), risesOf(struck, 4));
    expect(take.position).toBe(0);
    take.push(framesOf([{ time: 0.2, midi: 60, confidence: 0.45 }], 1), risesOf([{ time: 0.2, midi: 60 }], 1));
    expect(take.position).toBe(1);
  });

  test('believes a faint note once the player has clearly gone on from it', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const heard = played(SCALE.slice(0, 4));
    heard[2]!.confidence = 0.2;
    take.push(framesOf(heard.slice(0, 3), 2.3));
    expect(take.position).toBe(1);
    take.push(framesOf([{ time: 0.2, midi: heard[3]!.midi, confidence: 0.95 }], 0.5));
    expect(take.live().marks.flat().slice(0, 4)).toEqual(['hit', 'hit', 'hit', 'hit']);
  });

  test('does not start on a sound that has little to do with the piece', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const chatter = [60, 61, 66, 73].map((midi, i) => ({ time: 0.5 + i * 0.03, midi, confidence: 0.6 }));
    take.push(framesOf(chatter, 1));
    expect(take.startedAt).toBeNull();
    expect(take.live().marks.flat()).not.toContain('hit');
    take.push(framesOf(played(SCALE.slice(0, 3)), 2.5));
    expect(take.startedAt).toBeCloseTo(2, 1);
  });

  test('takes back a start that nothing came of', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    take.push(framesOf([{ time: 0.5, midi: 60, confidence: 0.9 }], 2));
    expect(take.startedAt).toBeCloseTo(0.5, 1);
    take.push(framesOf([], 5));
    expect(take.startedAt).toBeNull();
    take.push(framesOf(played(SCALE), 6));
    expect(take.startedAt).toBeCloseTo(8, 1);
    expect(take.finish()).toMatchObject({ correct: 8, missed: 0, complete: true });
  });

  test('gives a very long first note its time', () => {
    const groups = scoreOf(...SCALE).map((g, i) => ({ ...g, onset: i ? i + 5 : 0 }));
    // Six beats at a second each, in a piece that lets nobody go back further than a bar.
    const take = new Take(groups, FRAME, groups.map((_, i) => Math.max(0, i - 4)));
    const frames = framesOf([{ time: 0.5, midi: 60, confidence: 0.9 }, ...played(SCALE.slice(1), 1).map((h) => ({ ...h, time: h.time + 5.5 }))], 16);
    for (let i = 0; i < frames.length; i += KEYS) {
      take.push(frames.subarray(i, i + KEYS));
      if (take.now > 0.6) expect(take.startedAt).toBeCloseTo(0.5, 1);
    }
    expect(take.finish().seconds).toBeCloseTo(12, 1);
  });

  test('tells how it is going as it will be told in the end', () => {
    const take = new Take(scoreOf(...SCALE), FRAME);
    const notes = played(SCALE);
    const levels = new Float32Array(framesOf(notes, 4).length).fill(-60);
    for (const { time, midi } of notes) for (const d of [-1, 0, 1]) levels[(Math.round(time / FRAME) + d) * KEYS + midi - LOWEST_MIDI] = -midi;
    take.push(framesOf(notes, 4), undefined, levels);
    const { times, levels: heard } = take.live();
    // Six of the notes have been struck by now.
    expect(heard).toEqual([[-60], [-62], [-64], [-65], [-67], [-69], [null], [null]]);
    expect(times.map((t) => t && Math.round(10 * t) / 10)).toEqual([1, 1.5, 2, 2.5, 3, 3.5, null, null]);
  });
});

describe('the marker', () => {
  const SCORE = [[72], [74], [72], [74], [72], [60], [60, 64], [64], [48, 72], [74], [76], [74], [76], [72]];
  const noWayBack = SCORE.map((_, i) => i);
  const aBarBack = SCORE.map((_, i) => Math.max(0, i - 4));

  /** Feeds a take one frame at a time, as it comes from a microphone, and says everywhere the marker has been. */
  function follow(take: Take, frames: Float32Array): number[] {
    const trail: number[] = [];
    for (let i = 0; i < frames.length; i += KEYS) {
      take.push(frames.subarray(i, i + KEYS));
      if (take.marker !== trail.at(-1)) trail.push(take.marker);
    }
    return trail;
  }

  test.each([
    ['one right note and then nothing', [72], [0, 1]],
    ['one right note and three wrong ones', [72, 66, 68, 70, 74, 72], [0, 1, 2, 3]],
    ['two right notes and four wrong ones', [72, 74, 66, 68, 70, 66, 72, 74], [0, 1, 2, 3, 4]],
    ['three right notes and four wrong ones', [72, 74, 72, 66, 68, 70, 66, 74], [0, 1, 2, 3, 4]],
    ['starting again from the top', [72, 74, 72, 74, 72, 74, 72], [0, 1, 2, 3, 4, 5]],
  ])('does not go back in Speed mode after %s', (_, keys, expected) => {
    const heard = keys.map((midi, i) => ({ time: 1 + i * 0.6, midi, confidence: 0.95 }));
    expect(follow(new Take(scoreOf(...SCORE), FRAME, noWayBack), framesOf(heard, keys.length * 0.6 + 8))).toEqual(expected);
  });

  test.each([
    ['never goes back at all in Speed mode', noWayBack],
    ['never goes back further than it may in Read mode', aBarBack],
  ])('%s, whatever is played', (_, back) => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 150; n++) {
      const take = new Take(scoreOf(...SCORE), FRAME, back);
      const slips = random() * 0.8;
      let [time, at] = [0.5, 0];
      const notes: { time: number; midi: number; confidence: number }[] = [];
      while (notes.length < 40) {
        // Right notes, wrong ones, jumps to anywhere in the piece, long pauses, and all of it heard more or less clearly.
        if (random() < slips / 4) at = Math.floor(random() * SCORE.length);
        for (const midi of SCORE[at]!) notes.push({ time, midi: random() < slips ? 48 + Math.floor(random() * 32) : midi, confidence: 0.2 + 0.8 * random() });
        at = Math.min(SCORE.length - 1, at + 1);
        time += random() < 0.05 ? 6 : 0.15 + 0.5 * random();
      }
      const trail = follow(take, framesOf(notes, time + 1));
      trail.forEach((marker, i) => expect(marker).toBeGreaterThanOrEqual(back[Math.max(...trail.slice(0, i + 1))]!));
    }
  });

  test('stays put in Speed mode when the first note was only a try, but the clock starts with the second', () => {
    const take = new Take(scoreOf(...SCORE), FRAME, noWayBack);
    // A try at the first note, somebody talking, and then the player goes on from where the marker is.
    const talk = [66, 68, 70].map((midi, i) => ({ time: 2 + i * 0.3, midi, confidence: 0.95 }));
    follow(take, framesOf([{ time: 1, midi: 72, confidence: 0.95 }, ...talk], 8));
    expect(take.startedAt).toBeNull();
    expect(take.marker).toBe(1);
    expect(take.live()).toMatchObject({ marks: [['hit'], ...SCORE.slice(1).map((keys) => keys.map(() => 'unreached'))], wrong: [] });
    follow(take, framesOf(played(SCORE.slice(1), 0.5), 9));
    expect(take.startedAt).toBeCloseTo(9, 1);
    const result = take.finish();
    expect(result).toMatchObject({ missed: 0, accuracy: 1, complete: true, wrong: [] });
    expect(result.seconds).toBeCloseTo((SCORE.length - 2) * 0.5, 1);
  });
});

describe('summarise', () => {
  const groups = scoreOf([60], [62], [64], [65]);
  const marking = (over: Partial<Marking>): Marking => ({ marks: [['hit'], ['hit'], ['hit'], ['hit']], times: [1, 2, 3, 4], struck: [[1], [2], [3], [4]], wrong: [], ...over });

  test('counts a wrong note played for a right one as one mistake', () => {
    const r = summarise(groups, marking({ marks: [['hit'], ['wrong'], ['hit'], ['hit']], times: [1, null, 3, 4], wrong: [{ time: 2, midi: 63, confidence: 1, group: 1, key: 0 }] }));
    expect(r.accuracy).toBeCloseTo(3 / 4);
    expect(r.npm).toBeCloseTo(60);
  });

  test('counts an extra wrong note as a mistake of its own', () => {
    expect(summarise(groups, marking({ wrong: [{ time: 2.5, midi: 63, confidence: 1, group: 1, key: null }] })).accuracy).toBeCloseTo(4 / 5);
  });

  test('gives no speed for a single note', () => {
    expect(summarise(groups, marking({ marks: [['hit'], ['unreached'], ['unreached'], ['unreached']], times: [1, null, null, null] }))).toMatchObject({ npm: 0, complete: false });
  });
});
