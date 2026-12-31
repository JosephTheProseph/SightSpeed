import { KEYS } from '../core/picker.ts';
import { keyBands } from './attack.ts';
import { MELS } from './mel.ts';
import { CONTEXT } from './onset-model.ts';

/**
 * Measures how loudly each key sounds, in dB, from its own overtones. It has to be given the sound as it came from the
 * microphone, before the automatic volume makes quiet playing as loud as the rest.
 */
export class Strength {
  private readonly bands = keyBands();
  private readonly recent: Float32Array[] = [];

  /** Takes mel frames and returns 88 levels for each frame that the model answers for at the same time. */
  process(mel: Float32Array): Float32Array {
    const out: Float32Array[] = [];
    for (let i = 0; i < mel.length; i += MELS) {
      this.recent.push(this.levels(mel.subarray(i, i + MELS)));
      if (this.recent.length <= CONTEXT) continue;
      // A hammer blow takes a moment to swell, so the loudest of the frames that follow counts.
      const [now, ...later] = this.recent.slice(-CONTEXT - 1);
      out.push(now!.map((x, k) => Math.max(x, ...later.map((f) => f[k]!))));
      this.recent.shift();
    }
    const flat = new Float32Array(out.length * KEYS);
    out.forEach((x, i) => flat.set(x, i * KEYS));
    return flat;
  }

  private levels(frame: Float32Array): Float32Array {
    const at = (b: number) => 10 ** (Math.max(frame[b]!, frame[b - 1] ?? -Infinity, frame[b + 1] ?? -Infinity) / 10);
    return Float32Array.from(this.bands, (bands) => 10 * Math.log10(bands.reduce((sum, b) => sum + at(b), 0)));
  }
}
