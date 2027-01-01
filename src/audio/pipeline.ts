import { KEYS, LOWEST_MIDI } from '../core/picker.ts';
import { hertz } from '../core/score.ts';
import { Attack } from './attack.ts';
import { Background } from './background.ts';
import { Loudness } from './loudness.ts';
import { MelFrames, MODEL_RATE, SECONDS_PER_FRAME, type Range } from './mel.ts';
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
  /** How loud it is between the notes around each key, in dB, as the microphone heard it. */
  floors: Float32Array;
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
  private readonly background = new Background();
  /** The keys that can't be told from the sound that is being left out. */
  private lost: number[] = [];
  private readonly model: OnsetModel;
  private readonly corrected: number;

  /**
   * `before` is what was heard just before the take, so that strings still ringing from it don't pass for new notes.
   * `without` is a range of pitches to leave out from the start.
   */
  constructor(model: OnsetModel, inputRate: number, cents = 0, before: Float32Array = new Float32Array(0), without: Range | null = null) {
    this.model = model;
    this.corrected = cents;
    // Reading a flat piano slightly fast raises its pitch to where the model expects it.
    const speed = 2 ** (-cents / 1200);
    this.secondsPerFrame = SECONDS_PER_FRAME * speed;
    this.resampler = new Resampler((inputRate / MODEL_RATE) * speed);
    model.reset();
    this.leaveOut(without);
    const passed = this.process(before).onsets.length / KEYS;
    this.early = Math.round(before.length / inputRate / this.secondsPerFrame) - passed;
  }

  /**
   * Stop listening to a range of pitches, where the page makes a sound of its own, or listen to all of them again. Other keys lose
   * no more than an overtone or two that way.
   */
  leaveOut(range: Range | null): void {
    for (const part of [this.loudness, this.mel, this.untouched]) part.leaveOut(range);
    const within = (hz: number) => range != null && hz > range[0] && hz < range[1];
    this.lost = Array.from({ length: KEYS }, (_, k) => k).filter((k) => within(hertz(k + LOWEST_MIDI)));
  }

  process(input: Float32Array): Frames {
    const samples = this.resampler.process(input);
    this.pitch.process(samples);
    const mel = this.mel.process(this.loudness.process(samples));
    const onsets = this.model.process(mel);
    for (const key of this.lost) for (let i = key; i < onsets.length; i += KEYS) onsets[i] = 0;
    const rises = this.attack.process(mel);
    const untouched = this.untouched.process(samples);
    const levels = this.strength.process(untouched);
    const floors = this.background.process(untouched);
    const drop = Math.min(this.early, onsets.length / KEYS);
    this.early -= drop;
    const after = (x: Float32Array) => (drop > 0 ? x.slice(drop * KEYS) : x);
    return { onsets: after(onsets), rises: after(rises), levels: after(levels), floors: after(floors) };
  }

  /** The piano's pitch in cents from A440, or null if it can't be told yet. */
  get cents(): number | null {
    const c = this.pitch.cents;
    return c == null ? null : c + this.corrected;
  }
}
