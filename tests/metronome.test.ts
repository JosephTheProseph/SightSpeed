import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { FFT } from '../src/audio/fft.ts';
import { Metronome, soundOf, tickFor } from '../src/audio/metronome.ts';
import { Resampler } from '../src/audio/resampler.ts';
import { groupsOf, type Excerpt, type ExcerptInfo } from '../src/core/excerpt.ts';
import { hertz } from '../src/core/score.ts';

const tickAt = (...midi: number[]) => tickFor(midi.map((m, i) => ({ onset: i, bar: 1, keys: [{ midi: m, ids: [] }] })));
const TICK = tickAt(60);

describe('A tick', () => {
  test.each([44100, 48000, 96000])('at %i Hz stays within the pitches that the note detection leaves out', (rate) => {
    for (const tick of [TICK, tickAt(60, 96)]) {
      const sound = new Float32Array(rate / 4);
      sound.set(soundOf(tick, rate), rate / 100);
      expect(Math.max(...sound)).toBeGreaterThan(0.4);
      // It listens at 16 kHz.
      const heard = new Float32Array(4096);
      heard.set(new Resampler(rate / 16000).process(sound).subarray(0, 4096));
      const im = new Float32Array(4096);
      new FFT(4096).transform(heard, im);
      const energy = (from: number, to: number) => heard.reduce((sum, re, k) => sum + (k < 2048 && (k * 16000) / 4096 >= from && (k * 16000) / 4096 < to ? re ** 2 + im[k]! ** 2 : 0), 0);
      const outside = energy(0, tick.range[0]) + energy(tick.range[1], 8000);
      expect(10 * Math.log10(outside / energy(0, 8000))).toBeLessThan(-45);
    }
  });

  test('takes up no pitch that is needed in the piece it goes with', () => {
    for (const { id } of JSON.parse(readFileSync('src/excerpts/index.json', 'utf8')) as ExcerptInfo[]) {
      const groups = groupsOf(JSON.parse(readFileSync(`src/excerpts/${id}.json`, 'utf8')) as Excerpt);
      const [low, high] = tickFor(groups).range;
      const pitches = groups.flatMap((g) => [...g.keys.map((k) => k.midi), ...(g.ornaments ?? [])]).map(hertz);
      expect(pitches.filter((hz) => hz > low && hz < high), id).toEqual([]);
    }
  });

  test('moves up for a piece with notes as high as it is', () => {
    expect(tickAt(60, 92)).toBe(TICK);
    expect(tickAt(60, 93, 40).hz).toBeGreaterThan(TICK.hz);
    expect(tickFor([{ onset: 0, bar: 1, keys: [{ midi: 60, ids: [] }], ornaments: [96] }])).toBe(tickAt(96));
  });
});

describe('Metronome', () => {
  /** As much of a browser's sound as it needs. It writes down when each sound starts and stops. */
  function room() {
    const log: string[] = [];
    let names = 0;
    const context = {
      currentTime: 10,
      sampleRate: 48000,
      destination: {},
      createBuffer: (_: number, length: number, rate: number) => ({ duration: length / rate, copyToChannel() {} }),
      createBufferSource() {
        const name = String.fromCharCode(97 + names++);
        return {
          context,
          buffer: null as { duration: number } | null,
          loop: false,
          connect() {},
          start(at: number) {
            log.push(`${name} from ${at.toFixed(2)}, ${this.loop ? 'every' : 'once'} ${this.buffer!.duration.toFixed(2)}`);
          },
          stop: (at?: number) => void log.push(`${name} until ${at?.toFixed(2) ?? 'now'}`),
        };
      },
    };
    const metronome = new Metronome();
    metronome.onChange = (beat, first) => log.push(beat == null ? 'still' : `swings every ${beat} from ${first.toFixed(2)}`);
    return { log, context, keep: (beat: number, tick = TICK) => metronome.keep(beat, tick, context as unknown as AudioContext), stop: () => metronome.stop() };
  }

  test('ticks after a moment of quiet, and goes on by itself until it is stopped', () => {
    const { log, context, keep, stop } = room();
    keep(0.5);
    context.currentTime = 20;
    keep(0.5);
    stop();
    stop();
    expect(log).toEqual(['a from 10.60, every 0.50', 'swings every 0.5 from 0.60', 'a until now', 'still']);
  });

  test('changes to another tempo with the next tick, without a gap or a double tick', () => {
    const { log, context, keep } = room();
    keep(0.8);
    context.currentTime = 12.5;
    keep(0.4);
    // The ticks before came at 10.6, 11.4, 12.2 and would have come at 13.
    expect(log.slice(2)).toEqual(['a until 13.00', 'b from 13.00, every 0.40', 'swings every 0.4 from 0.50']);
  });

  test('makes a place of its own if there is none yet, and stays there until it stops', () => {
    const [own, given] = [room(), room()];
    vi.stubGlobal('AudioContext', function () {
      return own.context;
    });
    const metronome = new Metronome();
    metronome.keep(0.5, TICK, null);
    metronome.keep(1, TICK, given.context as unknown as AudioContext);
    expect([own.log.length, given.log]).toEqual([3, []]);
    metronome.stop();
    metronome.keep(1, TICK, given.context as unknown as AudioContext);
    expect(given.log).toEqual(['a from 10.60, every 1.00']);
    vi.unstubAllGlobals();
  });
});
