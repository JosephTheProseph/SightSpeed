import type { Excerpt } from './excerpt.ts';
import { tempoAt } from './expression.ts';
import { median } from './median.ts';
import type { ScoreGroup } from './score.ts';

/** One bar as a metronome counts it. */
export interface Bar {
  /** Where it begins, in quarter notes. */
  onset: number;
  /** How many beats it has, and how long one is in quarter notes. */
  beats: number;
  beat: number;
  /** The number of its first beat, counted through the whole excerpt from 0. */
  first: number;
}

/** Which beat of its bar something falls on, from 0, and how many there are. */
export interface Place {
  beat: number;
  beats: number;
}

/** Far less than any note lasts. */
const NEARLY = 0.01;
/** The accent only moves for players who have kept to the tempo for a whole bar, and for this many beats and steps. */
const LATELY = { beats: 4, steps: 3 };
/** That means that the later half of these notes is no more than this many beats further from the ticks than the earlier half. */
const DRIFT = 0.08;
/** It stays if they are less than this many beats away from it. Half a beat is the most there can be to the nearest tick. */
const AWAY = 0.6;

/** The bars of an excerpt. An upbeat is the end of a whole one, and two parts with a repeat sign between them make one. */
export function barsOf({ mei, bars, tempo }: Pick<Excerpt, 'mei' | 'bars' | 'tempo'>): Bar[] {
  const out: Bar[] = [];
  let whole = 4;
  let i = 0;
  for (const [, count, unit] of mei.matchAll(/<measure\b|<meterSig\b(?=[^>]*\bcount="(\d+)")(?=[^>]*\bunit="(\d+)")/g)) {
    if (count) {
      whole = (4 * Number(count)) / Number(unit);
      continue;
    }
    const [onset, end] = [bars[i]!, bars[++i]!];
    const last = out.at(-1);
    if (last && end < last.onset + last.beats * last.beat + NEARLY) continue;
    const { beat } = tempoAt(tempo, onset);
    out.push({ onset: last ? onset : end - whole, beats: Math.round(whole / beat), beat, first: last ? last.first + last.beats : 0 });
  }
  return out;
}

/** Tells a metronome which of its ticks are first beats. Those stay where they are for as long as the player keeps to them. */
export class Downbeats {
  private readonly bars: readonly Bar[];
  /** For each group, the beat it falls on, counted through the excerpt, and which of the marked tempos holds. */
  private readonly groups: readonly { beat: number; tempo: number }[];
  /** The tick that goes with beat 0. */
  private start = 0;
  /** The tempo of the last note heard, or null while waiting for the first. */
  private tempo: number | null = null;

  constructor(groups: readonly ScoreGroup[], excerpt: Pick<Excerpt, 'mei' | 'bars' | 'tempo'>) {
    this.bars = barsOf(excerpt);
    this.groups = groups.map(({ onset }) => {
      const bar = this.bars.findLast((b) => b.onset < onset + NEARLY) ?? this.bars[0]!;
      return { beat: bar.first + (onset - bar.onset) / bar.beat, tempo: excerpt.tempo.indexOf(tempoAt(excerpt.tempo, onset)) };
    });
  }

  /** The place in the bar of a tick, counted from 0. */
  placeOf(tick: number): Place {
    const at = tick - this.start;
    // Before the first note, one bar like the first follows another.
    const { first, beats } = (this.tempo != null && this.bars.findLast((b) => b.first <= at)) || this.bars[0]!;
    return { beat: (((at - first) % beats) + beats) % beats, beats };
  }

  /**
   * Go by where the player is. `struck` says for each group how many ticks there had been at that moment, as a fraction,
   * or null if it hasn't been played. The first note and a new tempo move the accent at once. After that it takes a player
   * who has lost or gained a beat and is back in time. Those with a tempo of their own hear it go on as it is.
   */
  follow(struck: readonly (number | null)[]): void {
    const played = struck.flatMap((tick, g) => (tick == null ? [] : [{ tick, start: tick - this.groups[g]!.beat, tempo: this.groups[g]!.tempo }])).sort((a, b) => b.tick - a.tick);
    const [latest] = played;
    const anew = latest?.tempo !== this.tempo;
    this.tempo = latest?.tempo ?? null;
    if (!latest) return;
    const start = anew || played.length === 1 ? latest.start : this.settled(played.filter((n) => n.tempo === this.tempo));
    if (start != null && (anew || Math.abs(start - this.start) >= AWAY)) this.start = Math.round(start);
  }

  /** The tick that would go with beat 0 by the last few notes, which come latest first. Null if they don't keep to the tempo. */
  private settled(notes: readonly { tick: number; start: number }[]): number | null {
    const enough = Math.max(LATELY.beats, this.placeOf(Math.floor(notes[0]!.tick)).beats);
    const last = notes.findIndex((n, i) => i >= LATELY.steps && notes[0]!.tick - n.tick >= enough);
    if (last < 0) return null;
    const starts = notes.slice(0, last + 1).map((n) => n.start);
    const half = starts.length >> 1;
    return Math.abs(median(starts.slice(0, half)) - median(starts.slice(-half))) <= DRIFT ? median(starts) : null;
  }
}
