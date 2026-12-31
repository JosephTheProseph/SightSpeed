import { askedAt, levelAt, passagesOf, type Dynamics, type Levels, type Tempo } from './expression.ts';
import type { ScoreGroup } from './score.ts';

export type Advice = 'Too fast!' | 'Too slow!' | 'Too loud!' | 'Too quiet!';

/** Seconds of playing to judge the tempo by, and how many of them there have to be. */
const LATELY = 8;
const ENOUGH = 4;
/** Far off is this many times faster or slower than marked, and this many levels louder or softer. From p to mf is two. */
const FAR_TEMPO = 1.4;
const FAR_LEVELS = 1.75;
/** It has to be that bad for this many seconds before anything is said. */
const PATIENCE = 2;
/** Seconds between any two messages. */
const PEACE = 8;
/** If nothing changes, the same is said again after this many seconds, then after twice as many, and so on. */
const REMINDER = 20;
/** A player who has been this much closer for as long has taken the advice, and is told straight away if it happens again. */
const HEEDED = 0.6;

/** How it stands with one kind of advice. Times are in seconds. */
interface Matter {
  /** Since when it has been far off, or close. */
  far: number | null;
  close: number | null;
  /** When it may be said again, and how long to wait after that. */
  until: number;
  wait: number;
}

/** Tells a player in Read mode when the tempo or the loudness is far from what is printed, but not all the time. */
export class Coach {
  private readonly groups: readonly ScoreGroup[];
  private readonly tempo: readonly Tempo[];
  private readonly dynamics: Dynamics;
  private readonly usual: number | null;
  private readonly matters = new Map<Advice, Matter>();
  private last = -Infinity;

  /** `usual` is how loud the player has been so far. See passagesOf. */
  constructor(groups: readonly ScoreGroup[], { tempo, dynamics }: { tempo: readonly Tempo[]; dynamics: Dynamics }, usual: number | null) {
    this.groups = groups;
    this.tempo = tempo;
    this.dynamics = dynamics;
    this.usual = usual;
  }

  /** What to say now, if anything. `times` and `levels` are those of the notes heard so far, and `next` is the group to play next. */
  advise(now: number, times: readonly (number | null)[], levels: Levels, next: number): Advice | null {
    const slower = this.slower(times, now);
    const [louder, softer] = this.offLevel(levels, next) ?? [];
    // How bad each thing is, if that can be told. Up to 1 is not worth a word.
    const faults: [Advice, number | undefined][] = [
      ['Too slow!', slower],
      ['Too fast!', slower && -slower],
      ['Too loud!', louder],
      ['Too quiet!', softer],
    ];
    let worst: { advice: Advice; fault: number; matter: Matter } | null = null;
    for (const [advice, fault] of faults) {
      if (fault == null) continue;
      const matter = this.matters.get(advice) ?? { far: null, close: null, until: 0, wait: REMINDER };
      this.matters.set(advice, matter);
      matter.far = fault > 1 ? (matter.far ?? now) : null;
      matter.close = fault < HEEDED ? (matter.close ?? now) : null;
      if (matter.close != null && now - matter.close >= PATIENCE) Object.assign(matter, { until: 0, wait: REMINDER });
      if (matter.far != null && now - matter.far >= PATIENCE && now >= matter.until && fault > (worst?.fault ?? 0)) worst = { advice, fault, matter };
    }
    if (!worst || now - this.last < PEACE) return null;
    this.last = now;
    worst.matter.until = now + worst.matter.wait;
    worst.matter.wait *= 2;
    return worst.advice;
  }

  /** How much slower than marked the player has lately been: 1 is far off, and below zero is faster. */
  private slower(times: readonly (number | null)[], now: number): number | undefined {
    const steps: { took: number; asked: number }[] = [];
    let before: { onset: number; time: number } | null = null;
    this.groups.forEach(({ onset }, g) => {
      const time = times[g];
      if (time == null) return;
      // Times run backwards where the player has gone back.
      if (before && time > before.time && time > now - LATELY) steps.push({ took: time - before.time, asked: askedAt(this.tempo, onset) - askedAt(this.tempo, before.onset) });
      before = { onset, time };
    });
    // A single stop to find the next notes is no slow tempo, so the longest one doesn't count.
    const [, ...rest] = steps.sort((a, b) => b.took - b.asked - (a.took - a.asked));
    const [took, asked] = rest.reduce(([t, a], step) => [t + step.took, a + step.asked], [0, 0]);
    return took >= ENOUGH ? Math.log(took / asked) / Math.log(FAR_TEMPO) : undefined;
  }

  /** How much too loud the last few notes were, and how much too soft: 1 is far off. */
  private offLevel(levels: Levels, next: number): [number, number] | undefined {
    const last = passagesOf(this.groups, levels, this.dynamics, this.usual)?.passages.at(-1);
    if (!last) return;
    // If the marking has just changed, it must be as wrong for what comes next, or else the advice would come too late.
    const now = last.louder + last.marked - levelAt(this.dynamics, this.groups[next]!.onset);
    return [Math.min(last.louder, now) / FAR_LEVELS, Math.min(-last.louder, -now) / FAR_LEVELS];
  }
}
