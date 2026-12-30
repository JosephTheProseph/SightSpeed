import { FFT, hann } from './fft.ts';

const SIZE = 8192;
const LOW_HZ = 120;
const HIGH_HZ = 1300;
/** Peaks more than this far below the loudest one are ignored. */
const DEPTH = 1e-2;

/**
 * Works out how far a piano is from A440 by measuring how far its partials sit from the equal-tempered grid.
 * Few acoustic pianos are exactly at pitch, and the model loses accuracy past about 20 cents.
 */
export class PitchReference {
  private readonly fft = new FFT(SIZE);
  private readonly window = hann(SIZE);
  private readonly rate: number;
  private buffer = new Float32Array(0);
  private x = 0;
  private y = 0;
  private total = 0;
  private strongest = 0;

  constructor(rate: number) {
    this.rate = rate;
  }

  process(samples: Float32Array): void {
    const buffer = new Float32Array(this.buffer.length + samples.length);
    buffer.set(this.buffer);
    buffer.set(samples, this.buffer.length);
    let at = 0;
    for (; at + SIZE <= buffer.length; at += SIZE / 2) this.measure(buffer.subarray(at, at + SIZE));
    this.buffer = buffer.slice(at);
  }

  private measure(samples: Float32Array): void {
    const re = Float32Array.from(samples, (v, i) => v * this.window[i]!);
    const im = new Float32Array(SIZE);
    this.fft.transform(re, im);
    const from = Math.floor((LOW_HZ * SIZE) / this.rate);
    const to = Math.ceil((HIGH_HZ * SIZE) / this.rate);
    const power = new Float32Array(to + 2);
    let loudest = 0;
    for (let k = from - 1; k <= to + 1; k++) {
      power[k] = re[k]! ** 2 + im[k]! ** 2;
      loudest = Math.max(loudest, power[k]!);
    }
    this.strongest = Math.max(this.strongest, Math.sqrt(loudest));
    for (let k = from; k <= to; k++) {
      const p = power[k]!;
      if (p < loudest * DEPTH || p < power[k - 1]! || p <= power[k + 1]!) continue;
      const [a, b, c] = [Math.log(power[k - 1]!), Math.log(p), Math.log(power[k + 1]!)];
      const hz = ((k + (0.5 * (a - c)) / (a - 2 * b + c)) * this.rate) / SIZE;
      const angle = 2 * Math.PI * 12 * Math.log2(hz / 440);
      // Loud partials count for more, which also keeps room noise between notes from having a say.
      const weight = Math.sqrt(p);
      this.x += weight * Math.cos(angle);
      this.y += weight * Math.sin(angle);
      this.total += weight;
    }
  }

  /** Cents sharp (positive) or flat (negative) of A440, or null until enough steady notes agree. */
  get cents(): number | null {
    if (this.total < 8 * this.strongest) return null;
    const agreement = Math.hypot(this.x, this.y) / this.total;
    return agreement < 0.6 ? null : (Math.atan2(this.y, this.x) / (2 * Math.PI)) * 100;
  }
}
