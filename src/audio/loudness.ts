import type { Range } from './mel.ts';
import { Notch } from './notch.ts';

/** The model hears best when the loudest notes peak around here, and copes with anything from a tenth of it up. */
const TARGET = 0.5;
const MOST = 30;
const LEAST = 0.2;
/** Time for the remembered peak to halve once the playing gets quieter. */
const HALF_LIFE = 20;

/** Slow automatic volume: follows the loudest recent note, so a quiet laptop microphone and a loud piano both work. */
export class Loudness {
  private peak = TARGET / MOST;
  private notch: Notch | null = null;
  private readonly rate: number;

  constructor(rate: number) {
    this.rate = rate;
  }

  /** Go by everything but a range of pitches, or by everything again. */
  leaveOut(range: Range | null): void {
    this.notch = range && new Notch(range, this.rate);
  }

  process(samples: Float32Array): Float32Array {
    let now = 0;
    for (const x of this.notch?.process(samples) ?? samples) now = Math.max(now, Math.abs(x));
    this.peak = Math.max(now, this.peak * 0.5 ** (samples.length / this.rate / HALF_LIFE));
    const gain = Math.min(MOST, Math.max(LEAST, TARGET / this.peak));
    return samples.map((x) => x * gain);
  }
}
