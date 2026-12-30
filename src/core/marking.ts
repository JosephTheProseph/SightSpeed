import type { HeardNote, Placement } from './follower.ts';
import type { ScoreGroup } from './score.ts';

export type Mark = 'hit' | 'missed' | 'unreached';

export interface WrongNote extends HeardNote {
  /** Group the player was on when it was heard. */
  group: number;
}

export interface Marking {
  /** marks[group][key], in the same order as the score. */
  marks: Mark[][];
  /** When each group was struck, in seconds, or null if none of it was heard. */
  times: (number | null)[];
  wrong: WrongNote[];
}

export interface MarkingRules {
  /** Evidence needed for a missing chord note when the rest of its chord was heard. */
  rescueInChord: number;
  /** The same, for a note that hides among the overtones of a lower one, such as the top of an octave. */
  rescueOvertone: number;
  /** Evidence needed when nothing else was struck at that moment. */
  rescueAlone: number;
  /** Evidence must also reach this share of the key beside it, because striking F sharp sounds a little like a G. */
  rescueBeside: number;
  /** Confidence needed before an unexpected note counts against the player. */
  wrongFrom: number;
  /** The same, for a pitch the piano may still be sounding by itself, or one far from anything printed nearby. */
  doubtfulFrom: number;
}

export const RULES: MarkingRules = { rescueInChord: 0.04, rescueOvertone: 0.02, rescueAlone: 0.12, rescueBeside: 0.2, wrongFrom: 0.65, doubtfulFrom: 0.85 };

/** Semitones from a string to the overtones most often mistaken for a separate note. */
const OVERTONES = [12, 19, 24, 28, 31, 34, 36];
/** Seconds for which a string goes on sounding loudly enough to be heard as something new. */
const RINGS_FOR = 2.5;
/** A slip lands within this many semitones of a printed note. */
const SLIP = 4;

/** How likely it is that a key was struck between two times, straight from the model. */
export type Evidence = (midi: number, from: number, to: number) => number;

/**
 * Settles the result once the whole performance is known. `heard` is every candidate note, `placed` the follower's
 * final reading of them.
 */
export function markPerformance(
  groups: readonly ScoreGroup[],
  heard: readonly HeardNote[],
  placed: readonly Placement[],
  evidence: Evidence,
  rules: MarkingRules = RULES,
): Marking {
  const reached = placed.length ? placed[placed.length - 1]!.group : -1;
  const marks: Mark[][] = groups.map((g, i) => g.keys.map(() => (i <= reached ? 'missed' : 'unreached')));
  const times: (number | null)[] = groups.map(() => null);
  const strikes = new Map<number, number[]>();
  for (const p of placed) {
    marks[p.group]![p.key] = 'hit';
    times[p.group] ??= p.heard.time;
    strikes.set(p.heard.midi, [...(strikes.get(p.heard.midi) ?? []), p.heard.time]);
  }

  // Look again, with the benefit of the score, for notes that were passed over.
  for (let g = 0; g <= reached; g++) {
    groups[g]!.keys.forEach((key, k) => {
      if (marks[g]![k] !== 'missed') return;
      const at = times[g];
      let from: number, to: number, needed: number;
      if (at != null) {
        const hidden = groups[g]!.keys.some((o, j) => marks[g]![j] === 'hit' && OVERTONES.includes(key.midi - o.midi));
        [from, to, needed] = [at - 0.1, at + 0.2, hidden ? rules.rescueOvertone : rules.rescueInChord];
      } else {
        const before = lastTime(times, g - 1, -1);
        const after = lastTime(times, g + 1, 1);
        if (before == null || after == null) return;
        [from, to, needed] = [before + 0.05, after - 0.05, rules.rescueAlone];
      }
      // Don't let another strike of the same key stand in for this one.
      for (const t of strikes.get(key.midi) ?? []) {
        if (at != null ? t > at : t > (from + to) / 2) to = Math.min(to, t - 0.08);
        else from = Math.max(from, t + 0.08);
      }
      if (to <= from) return;
      const beside = Math.max(evidence(key.midi - 1, from, to), evidence(key.midi + 1, from, to));
      if (evidence(key.midi, from, to) >= Math.max(needed, rules.rescueBeside * beside)) marks[g]![k] = 'hit';
    });
  }

  const wrong: WrongNote[] = [];
  const used = new Set(placed.map((p) => p.heard));
  if (placed.length) {
    const start = placed[0]!.heard.time;
    const end = placed[placed.length - 1]!.heard.time;
    let i = 0;
    for (const h of heard) {
      while (i + 1 < placed.length && placed[i + 1]!.heard.time <= h.time) i++;
      if (used.has(h) || h.confidence < rules.wrongFrom || h.time < start - 0.1 || h.time > end + 0.1) continue;
      const g = placed[i]!.group;
      // Striking a note again is a hesitation, not a wrong note.
      if ([g - 1, g].some((x) => groups[x]?.keys.some((k) => k.midi === h.midi))) continue;
      if ([g, g + 1].some((x) => groups[x]?.ornaments?.includes(h.midi))) continue;
      if (h.confidence < rules.doubtfulFrom && (ringing(h, placed) || !near(h.midi, groups.slice(Math.max(0, g - 1), g + 3)))) continue;
      wrong.push({ ...h, group: g });
    }
  }
  return { marks, times, wrong };
}

/** Whether this could be a string already sounding: the same note as before, or an overtone of one just played. */
function ringing(h: HeardNote, placed: readonly Placement[]): boolean {
  return placed.some(({ heard: p }) => h.time - p.time > -0.1 && h.time - p.time < RINGS_FOR && (h.midi === p.midi || OVERTONES.includes(h.midi - p.midi)));
}

const near = (midi: number, groups: readonly ScoreGroup[]) => groups.some((g) => g.keys.some((k) => Math.abs(k.midi - midi) <= SLIP));

function lastTime(times: readonly (number | null)[], from: number, step: 1 | -1): number | null {
  for (let i = from; i >= 0 && i < times.length; i += step) if (times[i] != null) return times[i]!;
  return null;
}
