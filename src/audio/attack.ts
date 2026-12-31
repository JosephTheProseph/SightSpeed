import { KEYS, LOWEST_MIDI } from '../core/picker.ts';
import { bandAt, MELS } from './mel.ts';
import { CONTEXT } from './onset-model.ts';

/** Overtones looked at for each key. */
const PARTIALS = 4;
/** Piano strings are stiff, which stretches their overtones a little. */
const STIFFNESS = 3e-4;

/** The mel bands in which the first overtones of each key sound. */
export function keyBands(): number[][] {
  return Array.from({ length: KEYS }, (_, k) => {
    const hz = 440 * 2 ** ((k + LOWEST_MIDI - 69) / 12);
    const at = Array.from({ length: PARTIALS }, (_, i) => bandAt((i + 1) * hz * Math.sqrt(1 + STIFFNESS * (i + 1) ** 2)));
    return at.filter((b) => b >= 0 && b < MELS);
  });
}

/**
 * Measures how much louder each key's own overtones have just become, in dB. A hammer makes them jump. A string that is
 * still ringing, or a chair scraping somewhere in the room, can look like a new note to the model but rarely does that.
 */
export class Attack {
  private readonly bands = keyBands();
  /** The latest frames, each blurred across neighbouring bands so that the exact tuning doesn't matter. */
  private readonly recent: Float32Array[] = [];

  /** Takes mel frames and returns 88 rises for each frame that the model answers for at the same time. */
  process(mel: Float32Array): Float32Array {
    const out: Float32Array[] = [];
    for (let i = 0; i < mel.length; i += MELS) {
      const frame = mel.subarray(i, i + MELS);
      this.recent.push(frame.map((x, b) => Math.max(x, frame[b - 1] ?? -Infinity, frame[b + 1] ?? -Infinity)));
      if (this.recent.length <= CONTEXT) continue;
      out.push(this.rises(this.recent.length - 1 - CONTEXT));
      if (this.recent.length > CONTEXT + 2) this.recent.shift();
    }
    const flat = new Float32Array(out.length * KEYS);
    out.forEach((x, i) => flat.set(x, i * KEYS));
    return flat;
  }

  private rises(at: number): Float32Array {
    const before = this.recent.slice(Math.max(0, at - 2), at);
    const after = this.recent.slice(at);
    return Float32Array.from(this.bands, (bands) => {
      const rise = bands.map((b) => Math.max(...after.map((f) => f[b]!)) - Math.min(...before.map((f) => f[b]!), 1e3));
      return before.length ? median(rise) : 0;
    });
  }
}

function median(x: number[]): number {
  const s = x.sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : s.length ? (s[mid - 1]! + s[mid]!) / 2 : 0;
}
