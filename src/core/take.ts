import { FINDING_SECONDS, Follower, type HeardNote, type Placement } from './follower.ts';
import { markPerformance, type Marking } from './marking.ts';
import { straysAmong } from './noise.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from './picker.ts';
import { restingIn } from './rests.ts';
import type { ScoreGroup } from './score.ts';

/** Confidence at which a heard note is worth showing or reacting to straight away. */
const SURE = 0.35;
/**
 * Once nothing clear has been heard for a while, a new note has to announce itself with a real jump in the sound. That
 * is easy to tell when little else is sounding, and it keeps ringing strings and noises from moving the player on.
 */
export const PAUSE = { seconds: 1, riseFrom: 3, riseFull: 9 };
/** Wait for the rest of the last chord this long before calling it done. */
const SETTLE_SECONDS = 0.35;
const LAST_CHORD_SECONDS = 1.2;
/**
 * A player who falls silent this close to the end has finished, with the last notes wrong or left out. The silence only
 * counts once those notes should have come and gone at the pace so far, since slow pieces like to end on long ones.
 */
const NEARLY_THERE_GROUPS = 2;
const NEARLY_THERE_SECONDS = 4;
/** With something else struck in place of the last notes, there is less doubt. */
const WRONG_END_SECONDS = 1;
/** Notes this close to each other were struck together. */
const TOGETHER_SECONDS = 0.15;
/** A start counts only if this share of the clear notes since then, or just before, belong in the piece. */
const MUST_FIT = 0.5;
/** Once a start counts, one or two wrong notes are not enough to doubt it. */
const TAKE_BACK = 2;
const AROUND_START = 0.3;
/** How long after a mistake it is shown while playing. */
const MISSED_AFTER_SECONDS = 0.3;
const WRONG_AFTER_SECONDS = 0.12;
/** One lone note of the piece and then nothing for this long was probably something else, or a try. */
const FALSE_START_SECONDS = 5;
/** But a very long first note may last this many seconds a crotchet. */
const SLOWEST = 1.5;
/** Having played this many groups, a player is under way for good. */
const UNDER_WAY_GROUPS = 4;
/** Clear notes it takes to be sure that a player has begun again from the top. */
const FRESH_START_NOTES = 3;

export interface Result extends Marking {
  /** Correct notes per minute, between the first and last notes played, without the rests. */
  npm: number;
  /** Share of what was played or should have been played that was right, 0 to 1. */
  accuracy: number;
  /** From the first note to the last. */
  seconds: number;
  /** How many of those went by in rests, which don't count towards the speed. */
  rests: number;
  correct: number;
  /** Notes left out, not counting those a wrong one was played for. */
  missed: number;
  /** Key presses in the whole excerpt. */
  total: number;
  /** False if the player stopped before the end. */
  complete: boolean;
  /** How loud each right note was, in dB, laid out like `marks`. Null where that isn't known. */
  levels: (number | null)[][];
}

/** One attempt at a score, from the first sound to the final marks. */
export class Take {
  readonly heard: HeardNote[] = [];
  /** Seconds of sound processed so far. */
  now = 0;
  private readonly groups: readonly ScoreGroup[];
  private readonly secondsPerFrame: number;
  private readonly back: readonly number[];
  private readonly follower: Follower;
  private readonly picker: NotePicker;
  /** Seconds that the first note may stand alone. */
  private readonly alone: number;
  private readonly history: Float32Array[] = [];
  private readonly rises: Float32Array[] = [];
  private readonly levels: Float32Array[] = [];
  private lastSure = -Infinity;
  private endReached: number | null = null;
  /** Whether there was a start the last time anyone asked. */
  private begun = false;
  private underWay = false;
  /** The furthest group that has been shown as the one to play next. */
  private furthest = 0;

  /** `back` says how far a player may go back from each group. By default that is all the way. */
  constructor(groups: readonly ScoreGroup[], secondsPerFrame: number, back: readonly number[] = groups.map(() => 0)) {
    this.groups = groups;
    this.secondsPerFrame = secondsPerFrame;
    this.back = back;
    this.follower = new Follower(groups, back);
    this.picker = new NotePicker(secondsPerFrame);
    this.alone = Math.max(FALSE_START_SECONDS, SLOWEST * ((groups[1]?.onset ?? 0) - groups[0]!.onset));
  }

  /**
   * Feed any number of frames of 88 probabilities. `rises`, if known, says how many dB louder each key's overtones
   * became at each frame, and `levels` how loud they were.
   */
  push(frames: Float32Array, rises?: Float32Array, levels?: Float32Array): void {
    for (let i = 0; i + KEYS <= frames.length; i += KEYS) {
      const frame = frames.subarray(i, i + KEYS);
      this.history.push(frame);
      if (rises) this.rises.push(rises.subarray(i, i + KEYS));
      if (levels) this.levels.push(levels.subarray(i, i + KEYS));
      this.now = this.history.length * this.secondsPerFrame;
      // Clearest first, so that a chord's strong notes place it before its faint ones are weighed up.
      for (const h of this.picker.push(frame).map(this.doubted).sort((a, b) => b.confidence - a.confidence)) {
        this.heard.push(h);
        this.follower.hear(h);
        if (h.confidence >= SURE) this.lastSure = h.time;
      }
      if (this.follower.position === this.groups.length - 1) this.endReached ??= this.now;
      else this.endReached = null;
    }
    if (this.startedAt != null) this.furthest = Math.max(this.furthest, this.next);
  }

  private readonly doubted = (h: HeardNote): HeardNote => {
    if (h.time - this.lastSure < PAUSE.seconds) return h;
    const rise = this.rises[Math.round(h.time / this.secondsPerFrame)]?.[h.midi - LOWEST_MIDI];
    if (rise == null) return h;
    return { ...h, confidence: h.confidence * Math.min(1, Math.max(0, (rise - PAUSE.riseFrom) / (PAUSE.riseFull - PAUSE.riseFrom))) };
  };

  /**
   * When the first note of the piece was struck, or null while waiting for it. Until the player is well under way this
   * can be taken back, because talking or trying out a few notes also hits on the right one now and then. Once the
   * marker has gone too far to return to the first note, no number of mistakes takes it back.
   */
  get startedAt(): number | null {
    const at = this.beginning();
    this.begun = at != null;
    return at;
  }

  private beginning(): number | null {
    const clear = this.placed().filter((p) => p.heard.confidence >= SURE);
    if (!clear.length) return null;
    const from = beginning(clear, this.committed ? this.alone : Infinity);
    if (this.underWay) return from;
    const groups = new Set(clear.map((p) => p.group)).size;
    if (groups === 1 && this.silence > this.alone) return null;
    if (this.committed) return from;
    const fits = clear.reduce((sum, p) => sum + p.heard.confidence, 0);
    const all = this.heard.reduce((sum, h) => (h.confidence >= SURE && h.time > from - AROUND_START ? sum + h.confidence : sum), 0);
    if (fits < all * MUST_FIT && !(this.begun && all - fits < TAKE_BACK)) return null;
    this.underWay = groups >= UNDER_WAY_GROUPS;
    return from;
  }

  /** Whether the marker has gone so far that it may not return to the first note. */
  private get committed(): boolean {
    return this.back[this.furthest]! > 0;
  }

  /** Notes placed in the score since the player last began from the top. Starting over also starts the clock over. */
  private placed(): Placement[] {
    const all = this.follower.placed();
    let from = 0;
    all.forEach((p, i) => {
      if (p.group !== 0 || !p.again) return;
      const clear = all.slice(i).filter((x) => x.heard.confidence >= SURE).length;
      if (clear >= (all[i - 1]!.group > 0 ? FRESH_START_NOTES : 1)) from = i;
    });
    return all.slice(from);
  }

  /** Seconds since a note was last heard clearly. */
  get silence(): number {
    return this.now - Math.max(0, this.lastSure);
  }

  get position(): number {
    return this.follower.position;
  }

  /** True once the last chord has been played and has had time to be heard in full. */
  get done(): boolean {
    if (this.endReached != null) return this.now - this.endReached > (this.follower.finished ? SETTLE_SECONDS : LAST_CHORD_SECONDS);
    return this.nearlyThere && this.silence > (this.wrongEnd ? WRONG_END_SECONDS : NEARLY_THERE_SECONDS) + this.toCome;
  }

  /** Whether something that doesn't belong was struck at least as many times as there are groups left. */
  private get wrongEnd(): boolean {
    let at = this.follower.placed().at(-1)?.heard.time ?? 0;
    let times = 0;
    for (const h of this.heard) {
      if (h.confidence < SURE || h.time <= at + TOGETHER_SECONDS) continue;
      at = h.time;
      times++;
    }
    return times >= this.groups.length - 1 - this.position;
  }

  /** Seconds from the last note played to the end of the piece, at the player's pace so far. */
  private get toCome(): number {
    const [first, here, last] = [this.groups[0]!, this.groups[Math.max(0, this.position)]!, this.groups.at(-1)!].map((g) => g.onset) as [number, number, number];
    const played = Math.max(0, this.lastSure - (this.startedAt ?? this.lastSure));
    return here > first ? (played * (last - here)) / (here - first) : 0;
  }

  private get nearlyThere(): boolean {
    return this.position >= Math.max(0, this.groups.length - 1 - NEARLY_THERE_GROUPS);
  }

  /** The group to play next. */
  private get next(): number {
    const at = this.follower.position;
    return Math.min(this.groups.length - 1, at < 0 || this.follower.groupComplete ? at + 1 : at);
  }

  /** Where to show the player. The best reading of what was heard can change, but this never goes back too far. */
  get marker(): number {
    return Math.max(this.startedAt == null ? 0 : this.next, this.back[this.furthest]!);
  }

  /** What was heard before the clock started doesn't count, unless it belongs in the piece. */
  private counted(placed: readonly Placement[]): HeardNote[] {
    const from = this.startedAt ?? Infinity;
    const kept = new Set(placed.map((p) => p.heard));
    return this.heard.filter((h) => h.time > from - AROUND_START || kept.has(h));
  }

  /**
   * How it is going. A note is only called missed or wrong after a moment, because the rest of a chord may still be on its
   * way and the next note often settles what the last one was.
   */
  live(): Pick<Result, 'marks' | 'wrong' | 'times' | 'levels'> {
    const blank = <T>(as: T) => this.groups.map((g) => g.keys.map(() => as));
    if (this.startedAt == null && !this.committed) return { marks: blank('unreached'), wrong: [], times: this.groups.map(() => null), levels: blank(null) };
    const placed = this.placed();
    const marking = markPerformance(this.groups, this.counted(placed), placed, this.evidence, { live: true });
    const { marks, wrong, times } = marking;
    const passed = placed.findLast((p) => p.heard.time < this.now - MISSED_AFTER_SECONDS)?.group ?? 0;
    const sure = wrong.filter((w) => w.time < this.now - WRONG_AFTER_SECONDS);
    const shown = marks.map((g, i) => g.map((m, k) => (m === 'hit' || (m === 'missed' && i < passed) || sure.some((w) => w.group === i && w.key === k) ? m : 'unreached')));
    return { marks: shown, wrong: sure, times, levels: this.levelsOf(marking) };
  }

  finish(): Result {
    this.follower.stop();
    const placed = this.placed();
    const marking = markPerformance(this.groups, this.counted(placed), placed, this.evidence);
    if (marking.times[0] != null) marking.times[0] = beginning(placed, this.committed ? this.alone : Infinity);
    if (this.nearlyThere) marking.marks = marking.marks.map((g) => g.map((m) => (m === 'unreached' ? 'missed' : m)));
    return summarise(this.groups, marking, this.levelsOf(marking));
  }

  private levelsOf({ marks, struck, times }: Marking): Result['levels'] {
    return this.groups.map(({ keys }, g) =>
      keys.map(({ midi }, k) => {
        const at = struck[g]![k] ?? times[g];
        return marks[g]![k] === 'hit' && at != null ? this.levelAt(at, midi) : null;
      }),
    );
  }

  /** How loud a key sounded at a time, in dB, if that is known. */
  private levelAt(time: number, midi: number): number | null {
    return this.levels[Math.round(time / this.secondsPerFrame)]?.[midi - LOWEST_MIDI] ?? null;
  }

  /** See straysAmong. */
  strays({ times, levels, wrong }: Pick<Result, 'times' | 'levels' | 'wrong'>): number | null {
    const sounded = (time: number | null | undefined, midi: number, level: number | null) => (time == null || level == null ? [] : [{ time, midi, level }]);
    const right = this.groups.flatMap(({ keys }, g) => keys.flatMap(({ midi }, k) => sounded(times[g], midi, levels[g]![k]!)));
    return straysAmong(right, wrong.flatMap(({ time, midi }) => sounded(time, midi, this.levelAt(time, midi))));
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

/**
 * When the first notes were struck. If they came one by one, the clock starts with the last, not while finding them. If
 * they stood `alone` for more seconds than that, they were only a try, and it starts with the notes after them.
 */
function beginning(placed: readonly Placement[], alone: number): number {
  let start = placed[0]!.heard.time;
  if (placed[0]!.group !== 0) return start;
  for (let i = 1; i < placed.length && placed[i - 1]!.group === 0; i++) {
    const most = placed[i]!.group === 0 ? FINDING_SECONDS : alone;
    if (placed[i]!.heard.time - placed[i - 1]!.heard.time > most) start = placed[i]!.heard.time;
  }
  return start;
}

export function summarise(groups: readonly ScoreGroup[], marking: Marking, levels: Result['levels'] = marking.marks.map((g) => g.map(() => null))): Result {
  const flat = marking.marks.flat();
  const correct = flat.filter((m) => m === 'hit').length;
  const missed = flat.filter((m) => m === 'missed').length;
  // Playing D for E is one mistake, a wrong note, and not a missed E as well.
  const errors = missed + marking.wrong.length;

  const times = marking.times.filter((t) => t != null);
  const seconds = times.length > 1 ? times[times.length - 1]! - times[0]! : 0;
  const rests = restingIn(groups, marking.times);
  const reached = marking.marks.findLastIndex((g) => g.some((m) => m !== 'unreached'));
  return {
    ...marking,
    npm: seconds > rests ? (correct * 60) / (seconds - rests) : 0,
    accuracy: correct + errors > 0 ? correct / (correct + errors) : 0,
    seconds,
    rests,
    correct,
    missed,
    total: flat.length,
    complete: reached === groups.length - 1,
    levels,
  };
}
