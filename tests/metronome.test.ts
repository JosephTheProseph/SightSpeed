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
    for (const [tick, accent] of [TICK, tickAt(60, 96)].flatMap((t) => [[t, false], [t, true]] as const)) {
      const sound = new Float32Array(rate / 4);
      sound.set(soundOf(tick, accent, rate), rate / 100);
      expect(Math.max(...sound)).toBeGreaterThan(accent ? 0.7 : 0.4);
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
    const sounds: Float32Array[] = [];
    let names = 0;
    const context = {
      currentTime: 10,
      sampleRate: 48000,
      outputLatency: 0,
      destination: {},
      createBuffer(_: number, length: number, rate: number) {
        const sound = new Float32Array(length);
        sounds.push(sound);
        return { duration: length / rate, copyToChannel: (part: Float32Array, _: number, at = 0) => sound.set(part, at) };
      },
      createBufferSource() {
        const name = String.fromCharCode(97 + names++);
        return {
          context,
          buffer: null as { duration: number } | null,
          loop: false,
          connect() {},
          start(at: number, into: number) {
            log.push(`${name} from ${at.toFixed(2)}, ${into.toFixed(2)} into ${this.loop ? 'rounds' : 'one'} of ${this.buffer!.duration.toFixed(2)}`);
          },
          stop: (at?: number) => void log.push(`${name} until ${at?.toFixed(2) ?? 'now'}`),
        };
      },
    };
    const metronome = new Metronome();
    metronome.onChange = (seconds, first) => log.push(seconds == null ? 'still' : `swings every ${seconds} from ${first.toFixed(2)}`);
    /** Three ticks to a bar, of which the one with this number is a first beat. */
    const keep = (seconds: number, accent = 0) => metronome.keep(seconds, TICK, bars(3, accent), context as unknown as AudioContext);
    return { log, sounds, context, metronome, keep };
  }
  const bars = (beats: number, accent = 0) => (tick: number) => ({ beat: (tick - accent + 10 * beats) % beats, beats });

  test('ticks after a moment of quiet, and goes on by itself until it is stopped', () => {
    const { log, context, metronome, keep } = room();
    keep(0.5);
    context.currentTime = 20;
    keep(0.5);
    metronome.stop();
    metronome.stop();
    expect(log).toEqual(['a from 10.60, 0.00 into rounds of 1.50', 'swings every 0.5 from 0.60', 'a until now', 'still']);
  });

  test('makes the first tick of each bar higher and louder', () => {
    const { sounds, keep } = room();
    keep(0.5);
    const [bar] = sounds;
    const ticks = [0, 1, 2].map((beat) => bar!.subarray(beat * 24000, (beat + 1) * 24000));
    // A wave goes up through the middle as often as its pitch says. This counts that in the first hundredth of a second.
    const pitch = (x: Float32Array) => x.slice(0, 480).filter((y, i) => i > 0 && y > 0 && x[i - 1]! <= 0).length;
    const [first, second, third] = ticks.map((t) => ({ pitch: pitch(t), loud: Math.max(...t) }));
    expect(third).toEqual(second);
    expect(first!.pitch / second!.pitch).toBeCloseTo(4 / 3, 0);
    expect(first!.loud / second!.loud).toBeGreaterThan(1.4);
  });

  test('changes to another tempo with the next tick, without a gap or a double tick, and goes on in the same bar', () => {
    const { log, context, keep } = room();
    keep(0.8);
    context.currentTime = 12.5;
    keep(0.4);
    // The ticks before came at 10.6, 11.4, 12.2 and would have come at 13, where the second bar begins.
    expect(log.slice(2)).toEqual(['a until 13.00', 'b from 13.00, 0.00 into rounds of 1.20', 'swings every 0.4 from 0.50']);
    context.currentTime = 13.1;
    keep(1);
    expect(log.slice(5)).toEqual(['b until 13.40', 'c from 13.40, 1.00 into rounds of 3.00', 'swings every 1 from 0.30']);
  });

  test('moves the accent with the next tick, and neither the ticks nor the pendulum', () => {
    const { log, context, keep } = room();
    keep(0.5);
    context.currentTime = 11.3;
    // Number 2 comes at 11.6 and would be the last of its bar. Now it is the first of one.
    keep(0.5, 2);
    expect(log.slice(2)).toEqual(['a until 11.60', 'b from 11.60, 0.00 into rounds of 1.50']);
    context.currentTime = 30;
    keep(0.5, 5);
    expect(log).toHaveLength(4);
  });

  test('can still change the first tick before it has come', () => {
    const { log, context, keep } = room();
    keep(0.5);
    context.currentTime = 10.1;
    keep(0.5, 1);
    expect(log.slice(2)).toEqual(['a until 10.60', 'b from 10.60, 1.00 into rounds of 1.50']);
  });

  test('knows how many ticks there have been', () => {
    const { context, metronome, keep } = room();
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now);
    expect(metronome.ticksAt(now)).toBeNull();
    keep(0.5);
    context.currentTime = 12.85;
    expect(metronome.ticksAt(now)).toBeCloseTo(4.5);
    expect(metronome.ticksAt(now - 1000)).toBeCloseTo(2.5);
    // Over wireless headphones each tick comes late.
    context.outputLatency = 0.2;
    expect(metronome.ticksAt(now)).toBeCloseTo(4.1);
    context.outputLatency = 0;
    // From number 5 at 13.1 on they are a second apart.
    keep(1);
    context.currentTime = 15.1;
    expect(metronome.ticksAt(now)).toBeCloseTo(7);
    vi.restoreAllMocks();
  });

  test('makes a place of its own if there is none yet, and stays there until it stops', () => {
    const [own, given] = [room(), room()];
    vi.stubGlobal('AudioContext', function () {
      return own.context;
    });
    const { metronome } = given;
    given.metronome.onChange = () => {};
    metronome.keep(0.5, TICK, bars(3), null);
    metronome.keep(1, TICK, bars(3), given.context as unknown as AudioContext);
    expect([own.log.length, given.log]).toEqual([3, []]);
    metronome.stop();
    metronome.keep(1, TICK, bars(3), given.context as unknown as AudioContext);
    expect(given.log).toEqual(['a from 10.60, 0.00 into rounds of 3.00']);
    vi.unstubAllGlobals();
  });
});
