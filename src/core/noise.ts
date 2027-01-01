import type { Levels } from './expression.ts';
import { median } from './median.ts';
import { KEYS, LOWEST_MIDI } from './picker.ts';

/** The noise is too much if somebody who plays every note right would get less than this share of them right. */
const TOO_FEW = 0.85;
/** Once it has been too much, it is over when they would get this share right. */
const ENOUGH = 0.88;
/** Seconds of sound to go by. A noise has to be there for three quarters of them, so that no cough and no chair counts. */
const LATELY = 5;
const LULLS = 0.25;
/** Seconds between two looks at it, and how long it has to be too much, or over, before that is believed. */
const EVERY = 0.5;
const PATIENCE = 2;
const RELIEF = 4;
/** Once the player has closed the warning, there is no other until it has been quiet for this many seconds. */
const PEACE = 60;

/**
 * How much louder than the sound between the notes a key usually has to be for half of the notes on it to be heard, in dB, and how
 * slowly that share changes. Measured with simulated takes in 14 kinds of noise.
 */
const HALF = 14.5;
const SLOPE = 6.1;
const AT_BEST = 0.99;

/** Right notes it takes to tell how loud a player is. */
const FEW = 8;
/**
 * How loud, in dB, until that is known: about as loud as a microphone can take. So at first only a noise counts that would be too much
 * for anybody.
 */
const LOUD = 24;

/** A wrong note this many dB softer than the right ones around it was hardly played on the same piano. */
const STRAY = 8;
/** Unless the player brushed against it: that is a key this many semitones from a right one at most, within so many seconds of it. */
const BESIDE = 2;
const ALONG = 0.15;
/** How many right ones to compare it with, how many of the latest right ones to count strays among, and how few are too few for that. */
const AROUND = 12;
const AMONG = 40;
const TOO_SOON = 20;
/** Strays still count for this many seconds of the next test, which begins without any. */
const LINGER = 30;

/** A note, and how loud it was in dB. */
export interface Sounded {
  time: number;
  midi: number;
  level: number;
}

/** What is known about the playing. */
export interface Playing {
  /** The keys that the score asks for, as MIDI numbers. */
  keys: readonly number[];
  /** How loud the player's notes are, in dB, if that is known. */
  loudness: number | null;
  /** See straysAmong. */
  strays: number | null;
}

/** How loud somebody plays, in dB, or null if there are too few right notes to tell. */
export function loudnessOf(levels: Levels): number | null {
  const known = levels.flat().filter((x) => x != null);
  return known.length < FEW ? null : median(known);
}

/**
 * Music from a loudspeaker, or somebody talking, can be taken for wrong notes. Those come much softer than the notes of the player
 * around them, even from one who makes many mistakes. Returns how many of those there were lately for each right note, or null if it is
 * too early to tell.
 */
export function straysAmong(right: readonly Sounded[], wrong: readonly Sounded[]): number | null {
  if (right.length < TOO_SOON) return null;
  const since = right.map((r) => r.time).sort((a, b) => a - b).at(-AMONG) ?? -Infinity;
  const strays = wrong.filter((w) => {
    if (w.time < since || right.some((r) => Math.abs(r.midi - w.midi) <= BESIDE && Math.abs(r.time - w.time) <= ALONG)) return false;
    const near = right.toSorted((a, b) => Math.abs(a.time - w.time) - Math.abs(b.time - w.time)).slice(0, AROUND);
    return w.level < median(near.map((r) => r.level)) - STRAY;
  });
  return strays.length / Math.min(AMONG, right.length);
}

/** Tells when there is so much noise in the room that many notes would be marked wrong, however well somebody plays. */
export class NoiseWatch {
  /** Whether there is too much noise. */
  excessive = false;
  private readonly floors: Float32Array[] = [];
  private now = 0;
  private looked = 0;
  /** Since when it has looked otherwise than `excessive` says. */
  private otherwise: number | null = null;
  private quietSince = 0;
  private closed = false;
  private strays = 0;
  private straysAt = -Infinity;

  /** Whether the player should be warned. */
  get warning(): boolean {
    return this.excessive && !this.closed;
  }

  /** The player has seen the warning. */
  close(): void {
    this.closed = true;
  }

  /** Listening breaks off. When it goes on, the noise may have gone, or there may be another. */
  rest(): void {
    this.floors.length = 0;
    this.excessive = false;
    this.otherwise = null;
    this.quietSince = this.now;
    this.straysAt = -Infinity;
  }

  /** Takes any number of frames of 88 floors, which say how loud it is between the notes around each key. `playing` is asked for now and then. */
  hear(floors: Float32Array, secondsPerFrame: number, playing: () => Playing): void {
    for (let i = 0; i + KEYS <= floors.length; i += KEYS) {
      this.floors.push(floors.subarray(i, i + KEYS));
      this.now += secondsPerFrame;
    }
    while (this.floors.length * secondsPerFrame > LATELY) this.floors.shift();
    if (this.now - this.looked < EVERY || (this.floors.length + 1) * secondsPerFrame < LATELY) return;
    this.looked = this.now;

    const { strays, ...rest } = playing();
    if (strays != null) [this.strays, this.straysAt] = [strays, this.now];
    const bad = this.expected(rest) < (this.excessive ? ENOUGH : TOO_FEW);
    if (bad === this.excessive) this.otherwise = null;
    else {
      this.otherwise ??= this.now;
      if (this.now - this.otherwise >= (bad ? PATIENCE : RELIEF)) [this.excessive, this.otherwise, this.quietSince] = [bad, null, this.now];
    }
    if (!this.excessive && this.now - this.quietSince >= PEACE) this.closed = false;
  }

  /** The share of notes that somebody who plays them all right would get right in this noise. */
  private expected({ keys, loudness }: Omit<Playing, 'strays'>): number {
    const floor = Array.from({ length: KEYS }, (_, k) => {
      const heard = Float32Array.from(this.floors, (f) => f[k]!).sort();
      return heard[Math.floor(LULLS * (heard.length - 1))]!;
    });
    const right = keys.reduce((sum, midi) => sum + AT_BEST / (1 + Math.exp((HALF - ((loudness ?? LOUD) - floor[midi - LOWEST_MIDI]!)) / SLOPE)), 0) / keys.length;
    return right / (1 + (this.now - this.straysAt < LINGER ? this.strays : 0));
  }
}
