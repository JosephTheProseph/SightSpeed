import { hertz, type ScoreGroup } from '../core/score.ts';
import type { Range } from './mel.ts';

/** A tick like two wooden sticks struck together. */
export interface Tick {
  hz: number;
  /** The pitches it takes up. The microphone hears it as well, so meanwhile the note detection has to do without these. */
  range: Range;
}

const TICK: Tick = { hz: 2300, range: [1750, 2900] };
/** For the few pieces that go up as high as the other one. */
const HIGH_TICK: Tick = { hz: 3650, range: [3050, 4250] };
const SECONDS = 0.06;
/** It swells up this gently, since a sudden start can be heard at every pitch, and then dies away. */
const ATTACK = 0.0025;
const DECAY = 0.012;
const VOLUME = 0.6;
/** Seconds of quiet before the first tick. */
const PAUSE = 0.6;

/** The tick that keeps out of the way of a piece. */
export function tickFor(groups: readonly ScoreGroup[]): Tick {
  const highest = Math.max(...groups.flatMap((g) => [...g.keys.map((k) => k.midi), ...(g.ornaments ?? [])]));
  return hertz(highest) < TICK.range[0] ? TICK : HIGH_TICK;
}

/** The sound of one tick, at this many samples a second. */
export function soundOf({ hz }: Tick, rate: number): Float32Array<ArrayBuffer> {
  return Float32Array.from({ length: Math.round(SECONDS * rate) }, (_, i) => {
    const t = i / rate;
    const loud = (t < ATTACK ? 0.5 - 0.5 * Math.cos((Math.PI * t) / ATTACK) : Math.exp((ATTACK - t) / DECAY)) * (1 - t / SECONDS);
    return VOLUME * loud * Math.sin(2 * Math.PI * hz * t);
  });
}

/** Ticks at a steady tempo for as long as it is asked to. */
export class Metronome {
  /** Told how far apart the ticks are and in how many seconds the first one comes, or null when they stop. */
  onChange: (beat: number | null, first: number) => void = () => {};
  private ticks: AudioBufferSourceNode | null = null;
  private beat: number | null = null;
  private tick: Tick | null = null;
  private began = 0;
  private own: AudioContext | null = null;

  /**
   * Tick every `beat` seconds. A new tempo takes over with the next tick, and the same again changes nothing.
   * `output` is where to play, if there is a place already. Otherwise it makes one of its own, for which browsers want a click.
   */
  keep(beat: number, tick: Tick, output: AudioContext | null): void {
    if (beat === this.beat && tick === this.tick) return;
    // Once it ticks it stays in its place, because each has a clock of its own.
    const context = this.ticks?.context ?? output ?? (this.own ??= new AudioContext());
    const now = context.currentTime;
    const at = this.beat == null ? now + PAUSE : this.began + this.beat * Math.ceil((now + SECONDS - this.began) / this.beat);
    this.ticks?.stop(at);
    // One beat of sound that goes round and round keeps time by itself, however busy the page is.
    const { sampleRate } = context;
    const buffer = context.createBuffer(1, Math.round(beat * sampleRate), sampleRate);
    buffer.copyToChannel(soundOf(tick, sampleRate), 0);
    const ticks = context.createBufferSource();
    ticks.buffer = buffer;
    ticks.loop = true;
    ticks.connect(context.destination);
    ticks.start(at);
    [this.ticks, this.beat, this.tick, this.began] = [ticks, beat, tick, at];
    this.onChange(beat, at - now);
  }

  stop(): void {
    if (this.beat == null) return;
    this.ticks?.stop();
    this.ticks = null;
    this.beat = null;
    this.onChange(null, 0);
  }
}
