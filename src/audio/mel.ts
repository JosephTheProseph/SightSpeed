import { FFT, hann } from './fft.ts';

/** What the transcription model was trained on. Changing any of these breaks it. */
export const MODEL_RATE = 16000;
export const HOP = 512;
export const MELS = 229;
export const SECONDS_PER_FRAME = HOP / MODEL_RATE;
const WINDOW = 2048;
const LOWEST_HZ = 30;
const RANGE_DB = 80;
/** How many frequencies on each side of a gap have a say in what fills it. */
const EDGE = 12;

/** The lowest and highest pitch of a range, in Hz. */
export type Range = readonly [number, number];

const toMel = (hz: number) => 1125 * Math.log(1 + hz / 700);
const toHz = (mel: number) => 700 * (Math.exp(mel / 1125) - 1);

/** Index of the band centred nearest to a frequency. */
export function bandAt(hz: number): number {
  const low = toMel(LOWEST_HZ);
  return Math.round(((toMel(hz) - low) * (MELS + 1)) / (toMel(MODEL_RATE / 2) - low)) - 1;
}

interface Band {
  from: number;
  weights: Float32Array;
}

function melBands(): Band[] {
  const bins = WINDOW / 2 + 1;
  const low = toMel(LOWEST_HZ);
  const step = (toMel(MODEL_RATE / 2) - low) / (MELS + 1);
  const edge = Array.from({ length: MELS + 2 }, (_, i) => toHz(low + i * step));
  return Array.from({ length: MELS }, (_, m) => {
    const [a, b, c] = [edge[m]!, edge[m + 1]!, edge[m + 2]!];
    const weights: number[] = [];
    let from = -1;
    for (let k = 0; k < bins; k++) {
      const hz = (k * MODEL_RATE) / WINDOW;
      const w = Math.min((hz - a) / (b - a), (c - hz) / (c - b));
      if (w <= 0) continue;
      if (from < 0) from = k;
      weights.push((w * 2) / (c - a));
    }
    return { from: Math.max(from, 0), weights: Float32Array.from(weights) };
  });
}

/** Streaming log-mel spectrogram. Frame n is centred on sample n * HOP. */
export class MelFrames {
  private readonly fft = new FFT(WINDOW);
  private readonly window = hann(WINDOW);
  private readonly bands = melBands();
  private readonly re = new Float32Array(WINDOW);
  private readonly im = new Float32Array(WINDOW);
  private readonly power = new Float32Array(WINDOW / 2 + 1);
  /** The first and last place in `power` to leave out. */
  private gap: Range | null = null;
  /** Half a window of silence comes first, so that frame 0 is centred on the first sample. */
  private buffer = new Float32Array(WINDOW / 2);

  /** Stop listening to a range of pitches, or listen to all of them again. */
  leaveOut(range: Range | null): void {
    this.gap = range && [Math.floor((range[0] * WINDOW) / MODEL_RATE), Math.ceil((range[1] * WINDOW) / MODEL_RATE)];
  }

  /** Returns the frames completed by these samples, one after another in a single array. */
  process(samples: Float32Array): Float32Array {
    const buffer = new Float32Array(this.buffer.length + samples.length);
    buffer.set(this.buffer);
    buffer.set(samples, this.buffer.length);
    const count = Math.max(0, Math.floor((buffer.length - WINDOW) / HOP) + 1);
    const out = new Float32Array(count * MELS);
    for (let i = 0; i < count; i++) this.frame(buffer.subarray(i * HOP, i * HOP + WINDOW), out.subarray(i * MELS, (i + 1) * MELS));
    this.buffer = buffer.slice(count * HOP);
    return out;
  }

  private frame(samples: Float32Array, out: Float32Array): void {
    for (let i = 0; i < WINDOW; i++) {
      this.re[i] = samples[i]! * this.window[i]!;
      this.im[i] = 0;
    }
    this.fft.transform(this.re, this.im);
    for (let k = 0; k < this.power.length; k++) this.power[k] = this.re[k]! ** 2 + this.im[k]! ** 2;
    if (this.gap) this.bridge(this.gap);

    let loudest = -Infinity;
    for (let m = 0; m < MELS; m++) {
      const { from, weights } = this.bands[m]!;
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i]! * this.power[from + i]!;
      const db = 10 * Math.log10(Math.max(1e-10, sum));
      out[m] = db;
      if (db > loudest) loudest = db;
    }
    for (let m = 0; m < MELS; m++) out[m] = Math.max(out[m]!, loudest - RANGE_DB);
  }

  /** Fills a gap evenly from what is just below it to what is just above. The model has never heard a piano with a hole in it. */
  private bridge([from, to]: Range): void {
    const around = (k: number) => Math.log(this.power.subarray(k, k + EDGE).reduce((sum, x) => sum + x, 1e-12) / EDGE);
    const [below, above] = [around(from - EDGE), around(to + 1)];
    for (let k = from; k <= to; k++) this.power[k] = Math.exp(below + ((above - below) * (k - from + 1)) / (to - from + 2));
  }
}
