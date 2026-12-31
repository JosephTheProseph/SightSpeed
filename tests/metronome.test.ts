import { describe, expect, test, vi } from 'vitest';
import { Metronome, tick } from '../src/audio/metronome.ts';
import { Resampler } from '../src/audio/resampler.ts';

const loudest = (x: Float32Array) => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

test.each([44100, 48000, 96000])('at %i Hz the note detection gets to hear next to nothing of a tick', (rate) => {
  const one = tick(rate);
  expect(loudest(one)).toBeGreaterThan(0.5);
  expect(loudest(one)).toBeLessThanOrEqual(1);
  // It listens at 16 kHz.
  const sound = new Float32Array(rate / 4);
  sound.set(one, rate / 10);
  const heard = loudest(new Resampler(rate / 16000).process(sound));
  expect(20 * Math.log10(heard / loudest(one))).toBeLessThan(-45);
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
    return { log, context, keep: (beat: number | null) => metronome.keep(beat, context as unknown as AudioContext) };
  }

  test('ticks after a moment of quiet, and goes on by itself until it is stopped', () => {
    const { log, context, keep } = room();
    keep(0.5);
    context.currentTime = 20;
    keep(0.5);
    keep(null);
    keep(null);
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
    metronome.keep(0.5, null);
    metronome.keep(1, given.context as unknown as AudioContext);
    expect([own.log.length, given.log]).toEqual([3, []]);
    metronome.keep(null, null);
    metronome.keep(1, given.context as unknown as AudioContext);
    expect(given.log).toEqual(['a from 10.60, every 1.00']);
    vi.unstubAllGlobals();
  });
});
