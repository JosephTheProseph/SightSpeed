import type { HeardNote } from './follower.ts';

export const LOWEST_MIDI = 21;
export const KEYS = 88;

/** Quieter peaks than this are never worth considering, even for a note the score expects. */
const FLOOR = 0.08;
/** A key can't be struck again within this many frames unless its signal has clearly dropped in between. */
const REARM = 3;

/**
 * Turns the model's stream of "this key was just struck" probabilities into separate notes.
 * It keeps weak candidates too, because the score decides later whether they make sense.
 */
export class NotePicker {
  private before = new Float32Array(KEYS);
  private now = new Float32Array(KEYS);
  private lastAt = new Int32Array(KEYS).fill(-1000);
  private dip = new Float32Array(KEYS);
  private frame = -1;
  private readonly secondsPerFrame: number;

  constructor(secondsPerFrame: number) {
    this.secondsPerFrame = secondsPerFrame;
  }

  /** Feed one frame of 88 probabilities. Notes come out one frame late, once their peak has passed. */
  push(probabilities: ArrayLike<number>): HeardNote[] {
    const out: HeardNote[] = [];
    for (let k = 0; k < KEYS; k++) {
      const next = probabilities[k]!;
      const x = this.now[k]!;
      this.dip[k] = Math.min(this.dip[k]!, x);
      if (x >= FLOOR && x > this.before[k]! && x >= next) {
        const gap = this.frame - this.lastAt[k]!;
        if (gap >= REARM || this.dip[k]! < x * 0.5) {
          out.push({ time: this.frame * this.secondsPerFrame, midi: k + LOWEST_MIDI, confidence: x });
          this.lastAt[k] = this.frame;
          this.dip[k] = 1;
        }
      }
      this.before[k] = x;
      this.now[k] = next;
    }
    this.frame++;
    return out;
  }
}
