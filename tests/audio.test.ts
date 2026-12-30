import { readFileSync } from 'node:fs';
import '@tensorflow/tfjs-backend-wasm';
import * as tf from '@tensorflow/tfjs-core';
import { beforeAll, expect, test } from 'vitest';
import { OnsetModel } from '../src/audio/onset-model.ts';
import { Pipeline } from '../src/audio/pipeline.ts';
import { Resampler } from '../src/audio/resampler.ts';
import { noteName } from '../src/core/score.ts';
import { Take, type Result } from '../src/core/take.ts';

const phrase = JSON.parse(readFileSync('tests/fixtures/phrase.json', 'utf8')) as { cents: number; seconds: number; groups: { onset: number; keys: number[] }[] };
const groups = phrase.groups.map((g, i) => ({ onset: g.onset, bar: 1, keys: g.keys.map((midi) => ({ midi, ids: [`${i}-${midi}`] })) }));
const pcm = readFileSync('tests/fixtures/phrase.wav').subarray(44);
const sound = Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
let model: OnsetModel;

beforeAll(async () => {
  await tf.setBackend('wasm');
  const weights = readFileSync('src/assets/onset-model.bin');
  model = new OnsetModel(JSON.parse(readFileSync('src/assets/onset-model.json', 'utf8')), weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.length) as ArrayBuffer);
});

function perform(cents: number, block = 1024): { result: Result; cents: number | null } {
  const pipeline = new Pipeline(model, 16000, cents);
  const take = new Take(groups, pipeline.secondsPerFrame);
  for (let i = 0; i < sound.length; i += block) take.push(pipeline.process(sound.subarray(i, i + block)));
  return { result: take.finish(), cents: pipeline.cents };
}

test('measures how far the piano is from concert pitch', () => {
  expect(perform(0).cents).toBeCloseTo(phrase.cents, -1);
  expect(Math.abs(perform(-20).cents! - phrase.cents)).toBeLessThan(5);
});

test('marks a recorded phrase as it was played', () => {
  const { result } = perform(phrase.cents);
  const missed = result.marks.flatMap((g, i) => g.flatMap((m, k) => (m === 'hit' ? [] : [`${i} ${noteName(groups[i]!.keys[k]!.midi)}`])));
  expect(missed).toEqual(['3 G4', '6 G3']);
  expect(result.wrong.map((w) => noteName(w.midi))).toEqual(['F♯4']);
  expect(result.complete).toBe(true);
  expect(Math.abs(result.seconds - phrase.seconds)).toBeLessThan(0.1);
});

test('gives the same marks however the sound is cut into blocks', () => {
  expect(perform(phrase.cents, 128).result.marks).toEqual(perform(phrase.cents, 5000).result.marks);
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
