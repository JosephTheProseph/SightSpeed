/** Zero crossings of the sinc on each side of an output sample. */
const REACH = 16;
/** Positions between two input samples at which the filter is tabulated. */
const PHASES = 256;

/**
 * Streaming resampler. `ratio` is input samples per output sample, so 48 kHz to 16 kHz is 3. A slightly different
 * ratio also shifts the pitch, which is how a piano that is not at A440 is brought back into tune for the model.
 */
export class Resampler {
  readonly ratio: number;
  private readonly half: number;
  private readonly table: Float32Array;
  private readonly width: number;
  private buffer: Float32Array;
  /** Position of the next output sample within the buffer. */
  private position: number;

  constructor(ratio: number) {
    this.ratio = ratio;
    const cutoff = Math.min(1, 1 / ratio) * 0.95;
    this.half = Math.ceil(REACH / cutoff);
    this.width = 2 * this.half;
    this.table = new Float32Array((PHASES + 1) * this.width);
    for (let p = 0; p <= PHASES; p++) {
      let sum = 0;
      for (let i = 0; i < this.width; i++) {
        const x = i - this.half + 1 - p / PHASES;
        const w = 0.5 * (1 + Math.cos((Math.PI * x) / this.half));
        const v = Math.abs(x) >= this.half ? 0 : x === 0 ? cutoff : (Math.sin(Math.PI * cutoff * x) / (Math.PI * x)) * w;
        this.table[p * this.width + i] = v;
        sum += v;
      }
      for (let i = 0; i < this.width; i++) this.table[p * this.width + i]! /= sum;
    }
    // Start with silence behind the first sample so that output sample 0 lines up with input sample 0.
    this.buffer = new Float32Array(this.half);
    this.position = this.half;
  }

  process(input: Float32Array): Float32Array {
    const buffer = new Float32Array(this.buffer.length + input.length);
    buffer.set(this.buffer);
    buffer.set(input, this.buffer.length);

    const out: number[] = [];
    let position = this.position;
    for (; Math.floor(position) + this.half < buffer.length; position += this.ratio) {
      const whole = Math.floor(position);
      const phase = (position - whole) * PHASES;
      const row = Math.floor(phase);
      const mix = phase - row;
      const a = row * this.width;
      const b = a + this.width;
      const first = whole - this.half + 1;
      let sum = 0;
      for (let i = 0; i < this.width; i++) {
        sum += buffer[first + i]! * (this.table[a + i]! * (1 - mix) + this.table[b + i]! * mix);
      }
      out.push(sum);
    }
    const keepFrom = Math.max(0, Math.floor(position) - this.half);
    this.buffer = buffer.slice(keepFrom);
    this.position = position - keepFrom;
    return Float32Array.from(out);
  }
}
