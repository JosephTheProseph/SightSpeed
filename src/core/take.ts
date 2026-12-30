import { Follower, type HeardNote, type Placement } from './follower.ts';
import { markPerformance, type Mark, type Marking } from './marking.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from './picker.ts';
import type { ScoreGroup } from './score.ts';

/** Confidence at which a heard note is worth showing or reacting to straight away. */
const SURE = 0.35;
/** Wait for the rest of the last chord this long before calling it done. */
const SETTLE_SECONDS = 0.35;
const LAST_CHORD_SECONDS = 1.2;
/** A player who falls silent this close to the end has finished, with the last notes wrong or left out. */
const NEARLY_THERE_GROUPS = 2;
const NEARLY_THERE_SECONDS = 4;
/** Clear notes it takes to be sure that a player has begun again from the top. */
const FRESH_START_NOTES = 3;

export interface Result extends Marking {
  /** Correct notes per minute, between the first and last notes played. */
  npm: number;
  /** Share of what was played or should have been played that was right, 0 to 1. */
  accuracy: number;
  seconds: number;
  correct: number;
  missed: number;
  /** Key presses in the whole excerpt. */
  total: number;
  /** False if the player stopped before the end. */
  complete: boolean;
}

/** One attempt at an excerpt, from the first sound to the final marks. */
export class Take {
  readonly heard: HeardNote[] = [];
  /** Seconds of sound processed so far. */
  now = 0;
  private readonly groups: readonly ScoreGroup[];
  private readonly secondsPerFrame: number;
  private readonly follower: Follower;
  private readonly picker: NotePicker;
  private readonly history: Float32Array[] = [];
  private lastSure = 0;
  private endReached: number | null = null;

  constructor(groups: readonly ScoreGroup[], secondsPerFrame: number) {
    this.groups = groups;
    this.secondsPerFrame = secondsPerFrame;
    this.follower = new Follower(groups);
    this.picker = new NotePicker(secondsPerFrame);
  }

  /** Feed any number of frames of 88 probabilities. */
  push(frames: Float32Array): void {
    for (let i = 0; i + KEYS <= frames.length; i += KEYS) {
      const frame = frames.subarray(i, i + KEYS);
      this.history.push(frame);
      this.now = this.history.length * this.secondsPerFrame;
      // Clearest first, so that a chord's strong notes place it before its faint ones are weighed up.
      for (const h of this.picker.push(frame).sort((a, b) => b.confidence - a.confidence)) {
        this.heard.push(h);
        this.follower.hear(h);
        if (h.confidence >= SURE) this.lastSure = h.time;
      }
      if (this.follower.position === this.groups.length - 1) this.endReached ??= this.now;
      else this.endReached = null;
    }
  }

  /** When the first note of the piece was struck, or null while waiting for it. */
  get startedAt(): number | null {
    return this.placed().find((p) => p.heard.confidence >= SURE)?.heard.time ?? null;
  }

  /** Notes placed in the score since the player last began from the top. Starting over also starts the clock over. */
  private placed(): Placement[] {
    const all = this.follower.placed();
    let from = 0;
    let struck = new Set<number>();
    all.forEach((p, i) => {
      if (p.group !== 0) return;
      if (all[i - 1]?.group || struck.has(p.key)) {
        if (all.slice(i).filter((x) => x.heard.confidence >= SURE).length >= FRESH_START_NOTES) from = i;
        struck = new Set();
      }
      struck.add(p.key);
    });
    return all.slice(from);
  }

  /** Seconds since a note was last heard clearly. */
  get silence(): number {
    return this.now - this.lastSure;
  }

  get position(): number {
    return this.follower.position;
  }

  /** True once the last chord has been played and has had time to be heard in full. */
  get done(): boolean {
    if (this.endReached != null) return this.now - this.endReached > (this.follower.finished ? SETTLE_SECONDS : LAST_CHORD_SECONDS);
    return this.nearlyThere && this.silence > NEARLY_THERE_SECONDS;
  }

  private get nearlyThere(): boolean {
    return this.position >= Math.max(0, this.groups.length - 1 - NEARLY_THERE_GROUPS);
  }

  /** The group to play next. */
  get next(): number {
    const at = this.follower.position;
    return Math.min(this.groups.length - 1, at < 0 || this.follower.groupComplete ? at + 1 : at);
  }

  /** Marks to show while playing. The group being played is left open until the player moves on. */
  liveMarks(): Mark[][] {
    const { marks } = markPerformance(this.groups, this.heard, this.placed(), this.evidence);
    const at = this.follower.position;
    if (at >= 0) marks[at] = marks[at]!.map((m) => (m === 'hit' ? 'hit' : 'unreached'));
    return marks;
  }

  finish(): Result {
    this.follower.stop();
    const marking = markPerformance(this.groups, this.heard, this.placed(), this.evidence);
    if (this.nearlyThere) marking.marks = marking.marks.map((g) => g.map((m) => (m === 'hit' ? 'hit' : 'missed')));
    return summarise(this.groups, marking);
  }

  /** The highest peak for a key between two times. A key struck just before then is still dying away, which is no peak. */
  private readonly evidence = (midi: number, from: number, to: number): number => {
    const k = midi - LOWEST_MIDI;
    const at = (frame: number) => this.history[frame]?.[k] ?? 0;
    const last = Math.min(this.history.length - 1, Math.round(to / this.secondsPerFrame));
    let best = 0;
    for (let f = Math.max(0, Math.round(from / this.secondsPerFrame)); f <= last; f++) {
      if (at(f) > best && at(f) >= at(f - 1) && at(f) >= at(f + 1)) best = at(f);
    }
    return best;
  };
}

export function summarise(groups: readonly ScoreGroup[], marking: Marking): Result {
  const flat = marking.marks.flat();
  const correct = flat.filter((m) => m === 'hit').length;
  const missed = flat.filter((m) => m === 'missed').length;

  // Playing D for E is one mistake, not a missed E and a wrong D.
  const unpaired = marking.marks.map((g) => g.filter((m) => m === 'missed').length);
  let errors = missed;
  for (const w of marking.wrong) {
    const g = [w.group, w.group + 1, w.group - 1].find((x) => (unpaired[x] ?? 0) > 0);
    if (g == null) errors++;
    else unpaired[g]!--;
  }

  const times = marking.times.filter((t) => t != null);
  const seconds = times.length > 1 ? times[times.length - 1]! - times[0]! : 0;
  const reached = marking.marks.findLastIndex((g) => g.some((m) => m !== 'unreached'));
  return {
    ...marking,
    npm: seconds > 0 ? (correct * 60) / seconds : 0,
    accuracy: correct + errors > 0 ? correct / (correct + errors) : 0,
    seconds,
    correct,
    missed,
    total: flat.length,
    complete: reached === groups.length - 1,
  };
}
