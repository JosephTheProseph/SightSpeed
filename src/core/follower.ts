import type { ScoreGroup } from './score.ts';

/** A note the microphone (or any other input) thinks was struck. */
export interface HeardNote {
  /** Seconds since listening began. */
  time: number;
  midi: number;
  /** 0 to 1. A MIDI keyboard would always send 1. */
  confidence: number;
}

/** Where a heard note was placed: `group` and `key` index into the score, or -1 for a note that is not in it. */
export interface Placement {
  heard: HeardNote;
  group: number;
  key: number;
  /** True if the player went back to get here. */
  again?: boolean;
}

export interface Tuning {
  /** Cost of passing a printed note without playing it. */
  miss: number;
  /** Cost of a confidently heard note that is not in the score at that point. */
  extra: number;
  /** Below this confidence an unexpected sound costs nothing. */
  extraFrom: number;
  extraFull: number;
  /** What may be only the overtone of a louder note struck at the same moment counts this much, for or against. */
  overtone: number;
  /** Taken off the cost of a missed note when a wrong one was played in its place. Two slips are likelier to be one. */
  instead: number;
  /** Confidence at which an expected note starts to count, and at which it counts fully. */
  matchFrom: number;
  matchFull: number;
  /**
   * Cost of believing the faintest of them. A string that is still ringing, or a bump in the room, often sounds a little
   * like the next note, so on its own a faint one must not move the player on. It is believed once a clear note further
   * on shows that it must have been played.
   */
  doubt: number;
  /** A chord may be spread by this many seconds before late notes start to cost. */
  spread: number;
  /** Cost of each printed note left over when the player is known to have stopped. */
  unplayed: number;
  /** How many groups ahead a player may jump. */
  jump: number;
  /** Cost of going back to try a passage again, and what each group of the way back adds to it. */
  again: number;
  againFar: number;
  /** The same for a player who has not got past the first notes yet. */
  afresh: number;
  /** Search width. */
  beam: number;
}

export const TUNING: Tuning = {
  miss: 1,
  extra: 0.7,
  extraFrom: 0.35,
  extraFull: 0.7,
  overtone: 0.25,
  instead: 0.5,
  matchFrom: 0.08,
  matchFull: 0.5,
  doubt: 0.7,
  spread: 0.12,
  unplayed: 0.5,
  jump: 8,
  again: 2.5,
  againFar: 0.02,
  afresh: 0.3,
  beam: 160,
};

interface State {
  /** Group being played, or -1 before the first note. */
  group: number;
  /** The furthest group reached so far. */
  furthest: number;
  /** Bit per key of the group already heard. */
  mask: number;
  cost: number;
  /** When the group was first heard. */
  since: number;
  /** Notes heard since then that are not in the score, and when the last of them came. */
  strays: number;
  strayAt: number;
  /** Last event placed, linked back to the start. */
  last: Step | null;
}

interface Step {
  heard: HeardNote;
  group: number;
  key: number;
  again?: boolean;
  prev: Step | null;
}

/** Notes this many seconds apart were struck as one. */
const TOGETHER = 0.08;
/** Semitones from a string to the overtones most often mistaken for a separate note. */
export const OVERTONES = [12, 19, 24, 28, 31, 34, 36];
/** Notes of the first chord this far apart were found one by one, or belong to two attempts at it. */
export const FINDING_SECONDS = 1;

const ramp = (x: number, from: number, full: number) => Math.min(1, Math.max(0, (x - from) / (full - from)));

/**
 * Follows a player through a score at whatever speed they choose.
 *
 * Every heard note is either the next expected note, a later one (skipping what lies between), an earlier one (going
 * back to try again), or not in the score.
 * All plausible readings are kept side by side and the cheapest one wins, so an early mistake can still be put right
 * by what is played next.
 *
 * Music repeats itself, so a few slips in one passage can make an earlier one look like a better fit. `back` rules that
 * out: it says, for each group, which is the first one that a player who has come that far may go back to.
 */
export class Follower {
  private states: State[];
  private readonly missCost: number[];
  /** Printed notes after each group. */
  private readonly notesAfter: number[];
  private readonly allNotes: number;
  /** Groups that contain each key. */
  private readonly where = new Map<number, number[]>();
  private readonly groups: readonly ScoreGroup[];
  private readonly back: readonly number[];
  private readonly t: Tuning;
  /** Notes heard in the last moment. */
  private just: HeardNote[] = [];

  constructor(groups: readonly ScoreGroup[], back: readonly number[] = groups.map(() => 0), tuning: Tuning = TUNING) {
    this.groups = groups;
    this.back = back;
    this.t = tuning;
    this.states = [{ group: -1, furthest: -1, mask: 0, cost: 0, since: -Infinity, strays: 0, strayAt: -Infinity, last: null }];
    this.missCost = groups.map((g) => g.keys.length * tuning.miss);
    this.allNotes = groups.reduce((sum, g) => sum + g.keys.length, 0);
    let left = this.allNotes;
    this.notesAfter = groups.map((g) => (left -= g.keys.length));
    groups.forEach((g, i) => g.keys.forEach((k) => this.where.set(k.midi, [...(this.where.get(k.midi) ?? []), i])));
  }

  hear(h: HeardNote): void {
    const { t, groups } = this;
    const next = new Map<number, State>();
    const offer = (s: State) => {
      const k = (s.group + 1) * 65536 + s.mask;
      const old = next.get(k);
      if (!old || s.cost < old.cost) next.set(k, s);
    };
    const clear = ramp(h.confidence, t.matchFrom, t.matchFull);
    this.just = this.just.filter((x) => h.time - x.time < TOGETHER);
    const weight = this.just.some((x) => x.confidence > h.confidence && OVERTONES.includes(h.midi - x.midi)) ? t.overtone : 1;
    this.just.push(h);
    const gain = clear * (1 + t.doubt) - t.doubt;
    const reward = gain > 0 ? gain * weight : gain;
    const ignore = t.extra * ramp(h.confidence, t.extraFrom, t.extraFull) * weight;

    for (const s of this.states) {
      const ornament = groups[s.group]?.ornaments?.includes(h.midi) || groups[s.group + 1]?.ornaments?.includes(h.midi);
      if (ornament || ignore <= 0) offer(s);
      else offer({ ...s, cost: s.cost + ignore, strays: s.strays + ignore / t.extra, strayAt: h.time });
      if (clear <= 0) continue;

      let passed = 0;
      if (s.group >= 0) {
        const keys = groups[s.group]!.keys;
        const k = keys.findIndex((x) => x.midi === h.midi);
        if (k >= 0 && !(s.mask & (1 << k))) {
          // A late chord note is likelier to belong to the next beat the later it comes.
          const late = 0.6 * ramp(h.time - s.since, t.spread, t.spread + 0.4);
          offer({ ...s, mask: s.mask | (1 << k), cost: s.cost - reward + late, last: { heard: h, group: s.group, key: k, prev: s.last } });
        }
        passed = t.miss * (keys.length - bits(s.mask));
      }
      // Two groups are never struck at once. A faint sound at that moment is most often an overtone.
      const gap = h.time - s.since;
      const rushed = 0.5 * (1 - ramp(gap, 0.02, 0.06)) + (1 - clear) * (1 - ramp(gap, 0.06, 0.12));
      const end = Math.min(groups.length - 1, s.group + t.jump);
      for (let g = s.group + 1; g <= end; g++) {
        const k = groups[g]!.keys.findIndex((x) => x.midi === h.midi);
        if (k >= 0) {
          // Whatever sounded before the first note was no attempt at it.
          const instead = s.group < 0 ? 0 : Math.min(s.strays, passed / t.miss);
          // A stray note at the same moment may belong to this group instead.
          const strays = h.time - s.strayAt < TOGETHER ? Math.min(1, s.strays - instead) : 0;
          const cost = s.cost + passed - t.instead * instead + rushed - reward;
          offer({ group: g, furthest: Math.max(s.furthest, g), mask: 1 << k, cost, since: h.time, strays, strayAt: s.strayAt, last: { heard: h, group: g, key: k, prev: s.last } });
        }
        passed += this.missCost[g]!;
      }
      // Players who stumble often go back a little and try again.
      for (const g of this.where.get(h.midi) ?? []) {
        if (g > s.group) break;
        if (g < this.back[s.furthest]!) continue;
        const k = groups[g]!.keys.findIndex((x) => x.midi === h.midi);
        const afresh = s.group === 0;
        if (g === s.group && !(s.mask & (1 << k)) && !(afresh && gap > FINDING_SECONDS)) continue;
        // A trill strikes its own note over and over.
        if (g === s.group && groups[g]!.ornaments?.includes(h.midi)) continue;
        // Striking the very first notes again simply means starting again.
        const cost = s.cost + (afresh ? t.afresh : t.again + t.againFar * (s.group - g)) - reward;
        offer({ group: g, furthest: s.furthest, mask: 1 << k, cost, since: h.time, strays: 0, strayAt: -Infinity, last: { heard: h, group: g, key: k, again: true, prev: s.last } });
      }
    }
    this.states = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, t.beam);
  }

  /**
   * Call once the player has stopped. Where a passage repeats itself, a reading that gets to the end is likelier
   * than one that leaves the last bars unplayed.
   */
  stop(): void {
    const total = (s: State) => s.cost + this.t.unplayed * (this.notesAfter[s.group] ?? this.allNotes);
    this.states.sort((a, b) => total(a) - total(b));
  }

  /** Group the player is on in the best reading so far; -1 before the first note. */
  get position(): number {
    return this.states[0]!.group;
  }

  /** Notes placed in the score by the best reading so far, in the order they were heard. */
  placed(): Placement[] {
    const out: Placement[] = [];
    for (let s = this.states[0]!.last; s; s = s.prev) out.push({ heard: s.heard, group: s.group, key: s.key, ...(s.again && { again: true }) });
    return out.reverse();
  }

  /** True once every key of the current group has been heard. */
  get groupComplete(): boolean {
    const s = this.states[0]!;
    return s.group >= 0 && bits(s.mask) === this.groups[s.group]!.keys.length;
  }

  /** True once every key of the last group has been heard. */
  get finished(): boolean {
    return this.position === this.groups.length - 1 && this.groupComplete;
  }
}

function bits(x: number): number {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
}
