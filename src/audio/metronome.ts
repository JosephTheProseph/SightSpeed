import type { Place } from '../core/downbeats.ts';
import { hertz, type ScoreGroup } from '../core/score.ts';
import type { Range } from './mel.ts';

/** A tick like two wooden sticks struck together. */
export interface Tick {
  hz: number;
  /** The first beat of a bar is higher. */
  accent: number;
  /** The pitches that both take up. The microphone hears them as well, so meanwhile the note detection has to do without these. */
  range: Range;
}

/** The accent is a major third above. The wider the range is, the more wrong notes go unnoticed, so both have to fit in here. */
const TICK: Tick = { hz: 2050, accent: 2600, range: [1750, 2900] };
/** For the few pieces that go up as high as the other one. */
const HIGH_TICK: Tick = { hz: 3400, accent: 4300, range: [3050, 4700] };
const SECONDS = 0.06;
/** It swells up this gently, since a sudden start can be heard at every pitch, and then dies away. */
const ATTACK = 0.0045;
const DECAY = 0.014;
const VOLUME = 0.6;
const ACCENT_VOLUME = 0.9;
/** Seconds of quiet before the first tick. */
const PAUSE = 0.6;

/** The tick that keeps out of the way of a piece. */
export function tickFor(groups: readonly ScoreGroup[]): Tick {
  const highest = Math.max(...groups.flatMap((g) => [...g.keys.map((k) => k.midi), ...(g.ornaments ?? [])]));
  return hertz(highest) < TICK.range[0] ? TICK : HIGH_TICK;
}

/** The sound of one tick, at this many samples a second. */
export function soundOf(tick: Tick, accent: boolean, rate: number): Float32Array<ArrayBuffer> {
  const [hz, volume] = accent ? [tick.accent, ACCENT_VOLUME] : [tick.hz, VOLUME];
  return Float32Array.from({ length: Math.round(SECONDS * rate) }, (_, i) => {
    const t = i / rate;
    const loud = (t < ATTACK ? 0.5 - 0.5 * Math.cos((Math.PI * t) / ATTACK) : Math.exp((ATTACK - t) / DECAY)) * (1 - t / SECONDS);
    return volume * loud * Math.sin(2 * Math.PI * hz * t);
  });
}

/** Bars of ticks going round and round. Times are in seconds, by the clock of the sound they are part of. */
interface Round {
  sound: AudioBufferSourceNode;
  tick: Tick;
  /** What was asked for, and how far apart the ticks are, which is a whole number of samples. */
  seconds: number;
  apart: number;
  /** When it begins, with which tick, and where in the bar that one is. */
  from: number;
  first: number;
  place: Place;
}

/** Ticks at a steady tempo for as long as it is asked to. */
export class Metronome {
  /** Told how far apart the ticks are and in how many seconds the first one comes, or null when they stop. */
  onChange: (seconds: number | null, first: number) => void = () => {};
  private round: Round | null = null;
  private own: AudioContext | null = null;

  /**
   * Tick every so many `seconds`. `placeOf` says where in its bar each tick is, counted from 0. Any change takes over with
   * the next tick, and the same again changes nothing. `output` is where to play, if there is a place already. Otherwise
   * it makes one of its own, for which browsers want a click.
   */
  keep(seconds: number, tick: Tick, placeOf: (tick: number) => Place, output: AudioContext | null): void {
    const before = this.round;
    // Once it ticks it stays in its place, because each has a clock of its own.
    const context = before?.sound.context ?? output ?? (this.own ??= new AudioContext());
    const now = context.currentTime;
    // The next one that isn't about to sound already.
    const ahead = before ? Math.max(0, Math.ceil((now + SECONDS - before.from) / before.apart)) : 0;
    const from = before ? before.from + ahead * before.apart : now + PAUSE;
    const first = before ? before.first + ahead : 0;
    const place = placeOf(first);
    const sameTempo = before?.seconds === seconds;
    if (sameTempo && before.tick === tick && before.place.beats === place.beats && (before.place.beat + ahead) % place.beats === place.beat) return;
    before?.sound.stop(from);

    // A bar of sound that goes round and round keeps time by itself, however busy the page is.
    const { sampleRate } = context;
    const samples = Math.round(seconds * sampleRate);
    const buffer = context.createBuffer(1, place.beats * samples, sampleRate);
    for (let beat = 0; beat < place.beats; beat++) buffer.copyToChannel(soundOf(tick, beat === 0, sampleRate), 0, beat * samples);
    const sound = context.createBufferSource();
    sound.buffer = buffer;
    sound.loop = true;
    sound.connect(context.destination);
    const apart = samples / sampleRate;
    sound.start(from, place.beat * apart);
    this.round = { sound, tick, seconds, apart, from, first, place };
    if (!sameTempo) this.onChange(seconds, from - now);
  }

  /** The number of the tick that is heard at a moment of the page's clock, as a fraction between two. Null if it is silent. */
  ticksAt(time: number): number | null {
    if (!this.round) return null;
    const { sound, apart, from, first } = this.round;
    const { currentTime, outputLatency = 0 } = sound.context as AudioContext;
    const heard = currentTime - outputLatency + (time - performance.now()) / 1000;
    return first + (heard - from) / apart;
  }

  stop(): void {
    if (!this.round) return;
    this.round.sound.stop();
    this.round = null;
    this.onChange(null, 0);
  }
}
