import type { HeardNote, Placement } from './follower.ts';
import type { ScoreGroup } from './score.ts';

export type Mark = 'hit' | 'missed' | 'unreached';

export interface WrongNote extends HeardNote {
  /** The group it was struck with, or was played instead of. */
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
  /** The same, for a note repeated from the chord before. Its string is still ringing, which hides a soft strike. */
  rescueRepeated: number;
  /** The same, for a note that hides among the overtones of a lower one, such as the top of an octave. */
  rescueOvertone: number;
  /** Evidence needed when nothing else was struck at that moment. */
  rescueAlone: number;
  /** The same, for a note that could be an overtone of the one before or after. */
  rescueEcho: number;
  /** The same, for a note with a wrong one close by at the same moment, which was probably played instead of it. */
  rescueReplaced: number;
  /** Evidence must also reach this share of the key beside it, because striking F sharp sounds a little like a G. */
  rescueBeside: number;
  /** A printed note may come this many seconds early or, within a chord, late. */
  early: number;
  late: number;
  /** Confidence a note needs to be accepted out of order. */
  strayFrom: number;
  /** Confidence needed before an unexpected note counts against the player. */
  wrongFrom: number;
  /** The same, for a pitch the piano may still be sounding by itself, or one far from anything printed nearby. */
  doubtfulFrom: number;
}

export const RULES: MarkingRules = { rescueInChord: 0.03, rescueRepeated: 0.008, rescueOvertone: 0.02, rescueAlone: 0.015, rescueEcho: 0.03, rescueReplaced: 0.2, rescueBeside: 0.2, early: 0.12, late: 0.35, strayFrom: 0.2, wrongFrom: 0.65, doubtfulFrom: 0.85 };

/** Semitones from a string to the overtones most often mistaken for a separate note. */
const OVERTONES = [12, 19, 24, 28, 31, 34, 36];
/** Seconds for which a string goes on sounding loudly enough to be heard as something new. */
const RINGS_FOR = 2.5;
/** A slip lands within this many semitones of a printed note. */
const SLIP = 4;
/** Notes this many seconds apart were struck together. */
const TOGETHER = 0.1;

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
  const reached = Math.max(-1, ...placed.map((p) => p.group));
  const marks: Mark[][] = groups.map((g, i) => g.keys.map(() => (i <= reached ? 'missed' : 'unreached')));
  const times: (number | null)[] = groups.map(() => null);
  const strikes = new Map<number, number[]>();
  for (const p of placed) {
    marks[p.group]![p.key] = 'hit';
    times[p.group] ??= p.heard.time;
    strikes.set(p.heard.midi, [...(strikes.get(p.heard.midi) ?? []), p.heard.time]);
  }

  const used = new Set(placed.map((p) => p.heard));
  const strike = (g: number, k: number, midi: number, time: number) => {
    marks[g]![k] = 'hit';
    strikes.set(midi, [...(strikes.get(midi) ?? []), time]);
  };

  // At speed, two hands drift apart by more than the time between their notes. The follower reads strictly in order, so
  // it skips a note that came early or late. Give those back to the score.
  const due = groups.map((_, g) => (g <= reached ? expected(groups, times, g) : null));
  for (let g = 0; g <= reached; g++) {
    groups[g]!.keys.forEach((key, k) => {
      if (marks[g]![k] !== 'missed' || due[g] == null) return;
      const [from, to] = [due[g]! - rules.early, due[g]! + (times[g] == null ? rules.early : rules.late)];
      let best: HeardNote | null = null;
      for (const h of heard) {
        if (h.time > to) break;
        if (h.midi !== key.midi || h.time < from || h.confidence < rules.strayFrom || used.has(h)) continue;
        if (!best || Math.abs(h.time - due[g]!) < Math.abs(best.time - due[g]!)) best = h;
      }
      if (!best) return;
      used.add(best);
      strike(g, k, key.midi, best.time);
    });
  }

  const wrong: WrongNote[] = [];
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

  // Look again, with the benefit of the score, for notes too faint to have been picked out.
  for (let g = 0; g <= reached; g++) {
    groups[g]!.keys.forEach((key, k) => {
      if (marks[g]![k] !== 'missed' || due[g] == null) return;
      const at = times[g];
      let from: number, to: number, needed: number;
      if (at != null) {
        const hidden = groups[g]!.keys.some((o, j) => marks[g]![j] === 'hit' && OVERTONES.includes(key.midi - o.midi));
        const held = groups[g - 1]?.keys.findIndex((o) => o.midi === key.midi) ?? -1;
        const repeated = held >= 0 && marks[g - 1]![held] === 'hit' && 2 * marks[g]!.filter((m) => m === 'hit').length >= marks[g]!.length - 1;
        [from, to, needed] = [at - 0.1, at + 0.2, repeated ? rules.rescueRepeated : hidden ? rules.rescueOvertone : rules.rescueInChord];
      } else {
        const before = lastTime(times, g - 1, -1);
        const after = lastTime(times, g + 1, 1);
        if (before == null || after == null) return;
        // An overtone of a neighbouring note can pass for this one.
        const echo = [g - 1, g + 1].some((x) => groups[x]?.keys.some((o) => OVERTONES.includes(key.midi - o.midi)));
        [from, to, needed] = [Math.min(before + 0.05, due[g]! - 0.05), Math.max(after - 0.05, due[g]! + 0.05), echo ? rules.rescueEcho : rules.rescueAlone];
      }
      // Don't let another strike of the same key stand in for this one.
      for (const t of strikes.get(key.midi) ?? []) {
        if (t > (at ?? (from + to) / 2)) to = Math.min(to, t - 0.08);
        else from = Math.max(from, t + 0.08);
      }
      if (to <= from) return;
      if (wrong.some((w) => w.time >= from && w.time <= to && Math.abs(w.midi - key.midi) <= SLIP)) needed = Math.max(needed, rules.rescueReplaced);
      const beside = Math.max(evidence(key.midi - 1, from, to), evidence(key.midi + 1, from, to));
      if (evidence(key.midi, from, to) >= Math.max(needed, rules.rescueBeside * beside)) marks[g]![k] = 'hit';
    });
  }

  settle(wrong, marks, times, due);
  return { marks, times, wrong };
}

/** Puts each wrong note with the missed one it was most likely played for, or else with what was struck at the time. */
function settle(wrong: WrongNote[], marks: readonly Mark[][], times: readonly (number | null)[], due: readonly (number | null)[]): void {
  const open = marks.map((g) => g.filter((m) => m === 'missed').length);
  for (const w of wrong) {
    const before = w.group;
    const after = times.findIndex((t, g) => g > before && t != null);
    const away = (g: number) => Math.abs((due[g] ?? Infinity) - w.time);
    let best = after > 0 && times[after]! - w.time < TOGETHER ? after : before;
    let instead = -1;
    for (let g = before; g <= (after < 0 ? before : after); g++) {
      if (!open[g] || (times[g] != null && away(g) > 2 * TOGETHER)) continue;
      if (instead < 0 || away(g) < away(instead)) instead = g;
    }
    if (instead >= 0) {
      best = instead;
      open[instead]!--;
    }
    w.group = best;
  }
}

/** When a group was struck, or would have been going by the groups around it. */
function expected(groups: readonly ScoreGroup[], times: readonly (number | null)[], g: number): number | null {
  if (times[g] != null) return times[g]!;
  const before = times.findLastIndex((t, i) => i < g && t != null);
  const after = times.findIndex((t, i) => i > g && t != null);
  // The times run backwards where the player went back.
  if (before < 0 || after < 0 || times[after]! < times[before]!) return null;
  const share = (groups[g]!.onset - groups[before]!.onset) / (groups[after]!.onset - groups[before]!.onset);
  return times[before]! + share * (times[after]! - times[before]!);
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
