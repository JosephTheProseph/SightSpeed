import { readFileSync } from 'node:fs';
import '@tensorflow/tfjs-backend-wasm';
import * as tf from '@tensorflow/tfjs-core';
import { beforeAll, expect, test } from 'vitest';
import { soundOf, tickFor } from '../src/audio/metronome.ts';
import { OnsetModel } from '../src/audio/onset-model.ts';
import type { Range } from '../src/audio/mel.ts';
import { Pipeline } from '../src/audio/pipeline.ts';
import { Resampler } from '../src/audio/resampler.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from '../src/core/picker.ts';
import { noteName } from '../src/core/score.ts';
import { Take, type Result } from '../src/core/take.ts';

const phrase = JSON.parse(readFileSync('tests/fixtures/phrase.json', 'utf8')) as { cents: number; seconds: number; groups: { onset: number; keys: number[] }[] };
const groups = phrase.groups.map((g, i) => ({ onset: g.onset, bar: 1, keys: g.keys.map((midi) => ({ midi, ids: [`${i}-${midi}`] })) }));
const pcm = readFileSync('tests/fixtures/phrase.wav').subarray(44);
const sound = Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
let model: OnsetModel;

beforeAll(async () => {
  await tf.setBackend('wasm');
  model = new OnsetModel(JSON.parse(readFileSync('src/assets/onset-model.json', 'utf8')));
});

function perform(cents: number, block = 1024, heard = sound, without: Range | null = null): { result: Result; cents: number | null } {
  const pipeline = new Pipeline(model, 16000, cents);
  pipeline.leaveOut(without);
  const take = new Take(groups, pipeline.secondsPerFrame);
  for (let i = 0; i < heard.length; i += block) {
    const { onsets, rises } = pipeline.process(heard.subarray(i, i + block));
    take.push(onsets, rises);
  }
  return { result: take.finish(), cents: pipeline.cents };
}

test('measures how far the piano is from concert pitch', () => {
  expect(perform(0).cents).toBeCloseTo(phrase.cents, -1);
  expect(Math.abs(perform(-20).cents! - phrase.cents)).toBeLessThan(5);
});

test('marks a recorded phrase as it was played', () => {
  const { result } = perform(phrase.cents);
  const amiss = result.marks.flatMap((g, i) => g.flatMap((m, k) => (m === 'hit' ? [] : [`${i} ${noteName(groups[i]!.keys[k]!.midi)} ${m}`])));
  expect(amiss).toEqual(['3 G4 wrong', '6 G3 missed']);
  expect(result.wrong.map((w) => noteName(w.midi))).toEqual(['F♯4']);
  expect(result.complete).toBe(true);
  expect(Math.abs(result.seconds - phrase.seconds)).toBeLessThan(0.1);
});

test('gives the same marks however the sound is cut into blocks', () => {
  expect(perform(phrase.cents, 128).result.marks).toEqual(perform(phrase.cents, 5000).result.marks);
});

test('hears the same notes while a metronome ticks as loudly as the piano plays, with accents that are louder still', () => {
  const tick = tickFor(groups);
  const loudest = sound.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const mixed = sound.slice();
  for (let n = 0, at = 1000; at < sound.length - 1000; at = 1000 + ++n * 0.4 * 16000) soundOf(tick, n % 3 === 0, 16000).forEach((x, i) => (mixed[at + i]! += (x / 0.6) * loudest));
  const plain = perform(phrase.cents).result;
  const { result } = perform(phrase.cents, 1024, mixed, tick.range);
  expect(result.marks).toEqual(plain.marks);
  expect(result.wrong.map((w) => w.midi)).toEqual(plain.wrong.map((w) => w.midi));
  // Without leaving its pitch out, the ticks would pass for notes.
  expect(perform(phrase.cents, 1024, mixed).result.wrong.length).toBeGreaterThan(3);
});

test('hears the difference between a string being struck and one still ringing', () => {
  const pipeline = new Pipeline(model, 16000, phrase.cents);
  const { rises } = pipeline.process(sound);
  const first = groups[0]!.keys[0]!.midi - LOWEST_MIDI;
  const rise = (from: number, to: number) => Math.max(...Array.from({ length: Math.round((to - from) / pipeline.secondsPerFrame) }, (_, i) => rises[(Math.round(from / pipeline.secondsPerFrame) + i) * KEYS + first]!));
  const struck = perform(phrase.cents).result.times[0]!;
  expect(rise(struck - 0.05, struck + 0.05)).toBeGreaterThan(10);
  expect(rise(struck + 0.15, struck + 0.3)).toBeLessThan(5);
});

test('tells noise in the room from the notes, even while they sound', () => {
  let seed = 1;
  const hiss = Float32Array.from(sound, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.1);
  /** How loud it is at most three quarters of the time, at each key of the phrase. */
  const floors = (heard: Float32Array) => {
    const { floors } = new Pipeline(model, 16000, phrase.cents).process(heard);
    return groups.flatMap((g) => g.keys.map(({ midi }) => Array.from({ length: floors.length / KEYS }, (_, i) => floors[i * KEYS + midi - LOWEST_MIDI]!).sort((a, b) => a - b)[Math.floor((0.25 * floors.length) / KEYS)]!));
  };
  const [notes, noise, both] = [sound, hiss, sound.map((x, i) => x + hiss[i]!)].map(floors) as [number[], number[], number[]];
  both.forEach((x, i) => {
    expect(Math.abs(x - noise[i]!)).toBeLessThan(3);
    expect(x - notes[i]!).toBeGreaterThan(10);
  });
});

test('says the same number of things about every moment', () => {
  const pipeline = new Pipeline(model, 16000, 0, sound.slice(0, 16000));
  for (let i = 16000; i < 48000; i += 1500) {
    const lengths = Object.values(pipeline.process(sound.subarray(i, i + 1500))).map((x: Float32Array) => x.length);
    expect(new Set(lengths).size).toBe(1);
  }
});

test('does not take strings that are still ringing when a take begins for new notes', () => {
  const heard = (from: number, before: Float32Array) => {
    const pipeline = new Pipeline(model, 16000, phrase.cents, before);
    const { onsets } = pipeline.process(sound.subarray(from * 16000));
    const picker = new NotePicker(pipeline.secondsPerFrame);
    const frames = Array.from({ length: onsets.length / KEYS }, (_, i) => onsets.subarray(i * KEYS, (i + 1) * KEYS));
    return frames.flatMap((f) => picker.push(f)).filter((h) => h.confidence > 0.35).map((h) => ({ midi: h.midi, time: from + h.time }));
  };
  const all = heard(0, new Float32Array(0));
  for (const from of [1.7, 2.3, 3.1]) {
    const rest = heard(from, sound.slice((from - 1) * 16000, from * 16000));
    const expected = all.filter((h) => h.time > from);
    expect(rest.length).toBe(expected.length);
    expect(expected.every((h) => rest.some((r) => r.midi === h.midi && Math.abs(r.time - h.time) < 0.05))).toBe(true);
  }
});

test('resamples without changing pitch or level', () => {
  const tone = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
  const out = new Resampler(3).process(tone);
  expect(Math.abs(out.length - 16000)).toBeLessThan(50);
  const middle = out.subarray(4000, 12000);
  const crossings = middle.filter((x, i) => i > 0 && middle[i - 1]! < 0 && x >= 0).length;
  expect(crossings).toBeGreaterThanOrEqual(219);
  expect(crossings).toBeLessThanOrEqual(221);
  expect(Math.max(...middle)).toBeCloseTo(1, 2);
});
