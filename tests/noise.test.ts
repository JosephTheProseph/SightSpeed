import { describe, expect, test } from 'vitest';
import { loudnessOf, NoiseWatch, straysAmong, type Playing, type Sounded } from '../src/core/noise.ts';
import { KEYS, LOWEST_MIDI } from '../src/core/picker.ts';
import { FRAME, SCALE } from './helpers.ts';

/** A player whose notes are at 15 dB. */
const PLAYER: Playing = { keys: SCALE.flat(), loudness: 15, strays: null };
/** How loud it is between the notes, in dB: in a quiet room, in one with a noise that costs this player a few notes, and in one where it costs them half. */
const QUIET = -30;
const SLIGHT = -12;
const LOUD = 0;

/** Lets a watch listen for some seconds and returns when the warning came up and when it went, as seconds since the start of this. */
function listen(watch: NoiseWatch, seconds: number, floor: (t: number, midi: number) => number, player = PLAYER): { up: number[]; gone: number[] } {
  const up: number[] = [];
  const gone: number[] = [];
  for (let t = 0; t < seconds; t += 2 * FRAME) {
    const before = watch.warning;
    watch.hear(Float32Array.from({ length: 2 * KEYS }, (_, i) => floor(t, LOWEST_MIDI + (i % KEYS))), FRAME, () => player);
    if (watch.warning !== before) (watch.warning ? up : gone).push(Math.round(t));
  }
  return { up, gone };
}

test('leaves whoever plays in a quiet room in peace, or in one with little noise', () => {
  expect(listen(new NoiseWatch(), 60, () => QUIET).up).toEqual([]);
  expect(listen(new NoiseWatch(), 60, () => SLIGHT).up).toEqual([]);
});

test('warns of a noise within seconds, and no longer than it lasts', () => {
  const { up, gone } = listen(new NoiseWatch(), 60, (t) => (t > 10 && t < 30 ? LOUD : QUIET));
  expect(up).toHaveLength(1);
  expect(up[0]).toBeGreaterThan(12);
  expect(up[0]).toBeLessThan(18);
  expect(gone).toHaveLength(1);
  expect(gone[0]).toBeGreaterThan(30);
  expect(gone[0]).toBeLessThan(37);
});

test('does not mind a noise that is soon over, or one between long lulls', () => {
  expect(listen(new NoiseWatch(), 60, (t) => (t > 10 && t < 13 ? LOUD : QUIET)).up).toEqual([]);
  expect(listen(new NoiseWatch(), 60, (t) => (t % 4 < 2 ? LOUD : QUIET)).up).toEqual([]);
});

test('says it once to whoever closes the message, until there is another noise after a quiet minute', () => {
  const watch = new NoiseWatch();
  expect(listen(watch, 20, () => LOUD).up).toHaveLength(1);
  watch.close();
  expect(watch.warning).toBe(false);
  expect(listen(watch, 60, () => LOUD).up).toEqual([]);
  expect(listen(watch, 60, (t) => (t < 30 ? QUIET : LOUD)).up).toEqual([]);
  expect(listen(watch, 75, () => QUIET).up).toEqual([]);
  expect(listen(watch, 20, () => LOUD).up).toHaveLength(1);
});

test('starts afresh after a pause', () => {
  const watch = new NoiseWatch();
  listen(watch, 20, () => LOUD);
  watch.rest();
  expect(watch.warning).toBe(false);
  expect(listen(watch, 20, () => QUIET).up).toEqual([]);
  watch.rest();
  expect(listen(watch, 20, () => LOUD).up[0]).toBeGreaterThan(4);
});

describe('what counts as too much', () => {
  test('goes by how loud the player is', () => {
    expect(listen(new NoiseWatch(), 20, () => SLIGHT, { ...PLAYER, loudness: 3 }).up).toHaveLength(1);
    expect(listen(new NoiseWatch(), 20, () => LOUD, { ...PLAYER, loudness: 33 }).up).toEqual([]);
  });

  test('has to be a lot more for a player who has not been heard yet', () => {
    expect(listen(new NoiseWatch(), 20, () => LOUD - 2, { ...PLAYER, loudness: null }).up).toEqual([]);
    expect(listen(new NoiseWatch(), 20, () => LOUD + 10, { ...PLAYER, loudness: null }).up).toHaveLength(1);
  });

  test('goes by the keys that the score asks for', () => {
    const rumble = (_: number, midi: number) => (midi < 50 ? LOUD : QUIET);
    expect(listen(new NoiseWatch(), 20, rumble).up).toEqual([]);
    expect(listen(new NoiseWatch(), 20, rumble, { ...PLAYER, keys: [36, 38, 40, 72] }).up).toHaveLength(1);
  });
});

describe('music or voices in the room', () => {
  const right: Sounded[] = Array.from({ length: 60 }, (_, i) => ({ time: i / 2, midi: 60 + (i % 5), level: 15 + (i % 5) }));
  const every = (n: number, level: number, midi = 72): Sounded[] => right.filter((_, i) => i % n === 1).map((r) => ({ time: r.time + 0.1, midi, level }));

  test('are told from wrong notes of the player by being soft', () => {
    expect(straysAmong(right, every(4, 5))).toBeCloseTo(0.25);
    expect(straysAmong(right, every(4, 13))).toBe(0);
    // Keys beside the right ones, brushed against by accident.
    expect(straysAmong(right, right.map((r) => ({ time: r.time + 0.05, midi: r.midi + 1, level: 0 })))).toBe(0);
    expect(straysAmong(right, [])).toBe(0);
    expect(straysAmong(right.slice(0, 10), every(4, 5))).toBeNull();
  });

  test('count as long as they are there', () => {
    const soft = right.map((r) => (r.time < 10 ? { ...r, level: r.level - 20 } : r));
    // Softer than most of the piece, but not than what was played just then.
    expect(straysAmong(soft, [{ time: 5.2, midi: 72, level: 0 }])).toBe(0);
    expect(straysAmong(right, every(4, 5).filter((w) => w.time < 9))).toBe(0);
  });

  test('bring up the warning, and keep it up into the next test', () => {
    const watch = new NoiseWatch();
    expect(listen(watch, 20, () => QUIET, { ...PLAYER, strays: 0.1 }).up).toEqual([]);
    expect(listen(watch, 20, () => QUIET, { ...PLAYER, strays: 0.3 }).up).toHaveLength(1);
    const { gone } = listen(watch, 60, () => QUIET);
    expect(gone).toHaveLength(1);
    expect(gone[0]).toBeGreaterThan(25);
  });
});

test('tells how loud somebody plays from eight notes on', () => {
  expect(loudnessOf([[10, null], [12], [14, 11], [13], [9], [30]])).toBeNull();
  expect(loudnessOf([[10, null], [12], [14, 11], [13], [9], [30], [12]])).toBe(12);
});
