import type { Range } from './mel.ts';

/**
 * Softens a range of pitches in a sound, the middle most of all, so that the rest can be measured. It isn't meant to be listened to.
 * This is the notch filter of the Audio EQ Cookbook (https://www.w3.org/TR/audio-eq-cookbook/), twice in a row.
 */
export class Notch {
  /** The last two samples that went into each filter, and the last two that came out. */
  private readonly past = [new Float64Array(4), new Float64Array(4)];
  private readonly turn: number;
  private readonly width: number;

  constructor([low, high]: Range, rate: number) {
    const middle = Math.sqrt(low * high);
    const w = (2 * Math.PI * middle) / rate;
    this.turn = -2 * Math.cos(w);
    this.width = (Math.sin(w) * (high - low)) / (2 * middle);
  }

  process(samples: Float32Array): Float32Array {
    const out = samples.slice();
    for (const p of this.past) {
      for (let i = 0; i < out.length; i++) {
        const x = out[i]!;
        const y = (x + this.turn * p[0]! + p[1]! - this.turn * p[2]! - (1 - this.width) * p[3]!) / (1 + this.width);
        p[1] = p[0]!;
        p[0] = x;
        p[3] = p[2]!;
        p[2] = y;
        out[i] = y;
      }
    }
    return out;
  }
}
