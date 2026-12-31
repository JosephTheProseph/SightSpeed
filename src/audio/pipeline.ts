import { KEYS } from '../core/picker.ts';
import { Attack } from './attack.ts';
import { Loudness } from './loudness.ts';
import { MelFrames, MODEL_RATE, SECONDS_PER_FRAME } from './mel.ts';
import type { OnsetModel } from './onset-model.ts';
import { PitchReference } from './pitch.ts';
import { Resampler } from './resampler.ts';
import { Strength } from './strength.ts';

/** What was made of a stretch of sound: 88 values per frame in each. */
export interface Frames {
  /** Probability that each key was just struck. */
  onsets: Float32Array;
  /** How many dB louder each key's overtones have just become. */
  rises: Float32Array;
  /** How loud each key's overtones are, in dB, as the microphone heard them. */
  levels: Float32Array;
}

/** Samples in, signs of notes being struck out. One of these covers one take. */
export class Pipeline {
  /** Real time covered by one frame, allowing for the pitch correction. */
  readonly secondsPerFrame: number;
  /** Frames still to come that belong to the time before the take. */
  private early = 0;
  private readonly resampler: Resampler;
  private readonly loudness = new Loudness(MODEL_RATE);
  private readonly mel = new MelFrames();
  private readonly pitch = new PitchReference(MODEL_RATE);
  private readonly attack = new Attack();
  private readonly untouched = new MelFrames();
  private readonly strength = new Strength();
  private readonly model: OnsetModel;
  private readonly corrected: number;

  /** `before` is what was heard just before the take, so that strings still ringing from it don't pass for new notes. */
  constructor(model: OnsetModel, inputRate: number, cents = 0, before: Float32Array = new Float32Array(0)) {
    this.model = model;
    this.corrected = cents;
    // Reading a flat piano slightly fast raises its pitch to where the model expects it.
    const speed = 2 ** (-cents / 1200);
    this.secondsPerFrame = SECONDS_PER_FRAME * speed;
    this.resampler = new Resampler((inputRate / MODEL_RATE) * speed);
    model.reset();
    const passed = this.process(before).onsets.length / KEYS;
    this.early = Math.round(before.length / inputRate / this.secondsPerFrame) - passed;
  }

  process(input: Float32Array): Frames {
    const samples = this.resampler.process(input);
    this.pitch.process(samples);
    const mel = this.mel.process(this.loudness.process(samples));
    const onsets = this.model.process(mel);
    const rises = this.attack.process(mel);
    const levels = this.strength.process(this.untouched.process(samples));
    const drop = Math.min(this.early, onsets.length / KEYS);
    this.early -= drop;
    return drop > 0 ? { onsets: onsets.slice(drop * KEYS), rises: rises.slice(drop * KEYS), levels: levels.slice(drop * KEYS) } : { onsets, rises, levels };
  }

  /** The piano's pitch in cents from A440, or null if it can't be told yet. */
  get cents(): number | null {
    const c = this.pitch.cents;
    return c == null ? null : c + this.corrected;
  }
}
