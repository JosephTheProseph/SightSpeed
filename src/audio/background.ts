import { KEYS, LOWEST_MIDI } from '../core/picker.ts';
import { hertz } from '../core/score.ts';
import { bandAt, MELS } from './mel.ts';
import { CONTEXT } from './onset-model.ts';

/** How far up to look from each key, as a multiple of its pitch. Its loudest overtones are there. */
const REACH = 3;
/** The lowest keys have few bands of their own, so they get a fair number all the same. */
const FEWEST = 9;
/** This share of the pitches may be quieter than what comes out. */
const QUIET = 0.25;

/**
 * Measures how much sound there is between the notes around each key, in dB. Strings only sound at certain pitches, while most noises
 * are at all of them. So even in the middle of dense music, the quiet pitches say how loud the rest of the room is. It has to be given
 * the sound as it came from the microphone.
 */
export class Background {
  private readonly spans = Array.from({ length: KEYS }, (_, k) => {
    const hz = hertz(k + LOWEST_MIDI);
    const from = Math.max(0, bandAt(hz));
    const to = Math.min(MELS, Math.max(from + FEWEST, bandAt(REACH * hz) + 1));
    return [Math.min(from, to - FEWEST), to] as const;
  });
  private readonly recent: Float32Array[] = [];

  /** Takes mel frames and returns 88 floors for each frame that the model answers for at the same time. */
  process(mel: Float32Array): Float32Array {
    const out: Float32Array[] = [];
    for (let i = 0; i < mel.length; i += MELS) {
      const frame = mel.subarray(i, i + MELS);
      this.recent.push(
        Float32Array.from(this.spans, ([from, to]) => {
          const pitches = frame.slice(from, to).sort();
          return pitches[Math.floor(QUIET * (pitches.length - 1))]!;
        }),
      );
      if (this.recent.length > CONTEXT) out.push(this.recent.shift()!);
    }
    const flat = new Float32Array(out.length * KEYS);
    out.forEach((x, i) => flat.set(x, i * KEYS));
    return flat;
  }
}
