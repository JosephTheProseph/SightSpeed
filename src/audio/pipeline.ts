import { KEYS } from '../core/picker.ts';
import { Attack } from './attack.ts';
import { Loudness } from './loudness.ts';
import { MelFrames, MODEL_RATE, SECONDS_PER_FRAME } from './mel.ts';
import type { OnsetModel } from './onset-model.ts';
import { PitchReference } from './pitch.ts';
import { Resampler } from './resampler.ts';

/** What was made of a stretch of sound: 88 values per frame in each. */
export interface Frames {
  /** Probability that each key was just struck. */
  onsets: Float32Array;
  /** How many dB louder each key's overtones have just become. */
  rises: Float32Array;
}

/** Samples in, signs of notes being struck out. One of these covers one take. */
export class Pipeline {
  /** Real time covered by one frame, allowing for the pitch correction. */
  readonly secondsPerFrame: number;
  /** Frames produced so far. */
  frames = 0;
  private readonly resampler: Resampler;
  private readonly loudness = new Loudness(MODEL_RATE);
  private readonly mel = new MelFrames();
  private readonly pitch = new PitchReference(MODEL_RATE);
  private readonly attack = new Attack();
  private readonly model: OnsetModel;
  private readonly corrected: number;

  constructor(model: OnsetModel, inputRate: number, cents = 0) {
    this.model = model;
    this.corrected = cents;
    // Reading a flat piano slightly fast raises its pitch to where the model expects it.
    const speed = 2 ** (-cents / 1200);
    this.secondsPerFrame = SECONDS_PER_FRAME * speed;
    this.resampler = new Resampler((inputRate / MODEL_RATE) * speed);
    model.reset();
  }

  process(input: Float32Array): Frames {
    const samples = this.resampler.process(input);
    this.pitch.process(samples);
    const mel = this.mel.process(this.loudness.process(samples));
    const onsets = this.model.process(mel);
    this.frames += onsets.length / KEYS;
    return { onsets, rises: this.attack.process(mel) };
  }

  /** The piano's pitch in cents from A440, or null if it can't be told yet. */
  get cents(): number | null {
    const c = this.pitch.cents;
    return c == null ? null : c + this.corrected;
  }
}
