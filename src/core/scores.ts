import type { Excerpt } from './excerpt.ts';
import { dynamicScore, tempoScore } from './expression.ts';
import type { ScoreGroup } from './score.ts';
import type { Result } from './take.ts';

/** Speed mode asks for random phrases, as fast as they will go. Read mode asks for an excerpt, just as it is marked. */
export type Mode = 'speed' | 'read';

/** What an attempt is judged by. All but `npm` go from 0 to 1, and are null if there was nothing to measure. */
export interface Scores {
  npm: number;
  /** The share of notes that were right. */
  accuracy: number;
  tempo: number | null;
  dynamics: number | null;
  /** The average of these three. */
  total: number | null;
}

export interface Metric {
  key: keyof Scores;
  name: string;
  unit: '' | '%';
}

/** The figures that count in each mode, the most important one first. */
export const METRICS: Record<Mode, readonly [Metric, ...Metric[]]> = {
  speed: [
    { key: 'npm', name: 'Notes per minute', unit: '' },
    { key: 'accuracy', name: 'Accuracy', unit: '%' },
  ],
  read: [
    { key: 'total', name: 'Total accuracy', unit: '%' },
    { key: 'tempo', name: 'Tempo', unit: '%' },
    { key: 'dynamics', name: 'Dynamics', unit: '%' },
    { key: 'accuracy', name: 'Notes', unit: '%' },
  ],
};

export interface Verdict {
  scores: Scores;
  /** Speed as a share of the marked tempo. */
  pace: number | null;
  /** How loud to expect this player to be from now on. */
  usual: number | null;
}

/** A share in whole percent. It is rounded down, so that 100% means perfect. */
export const percent = (share: number): number => Math.floor(share * 100 + 1e-6);

/** How often a key or an interval has to come up before the share of right ones means much. */
export const ENOUGH_TIMES = 10;

/**
 * The plain average of right notes, tempo and dynamics, taken from the figures on the page, so that anyone can check it
 * there. What could not be measured is left out.
 */
export function totalAccuracy({ accuracy, tempo, dynamics }: Pick<Scores, 'accuracy' | 'tempo' | 'dynamics'>): number {
  const parts = [accuracy, tempo, dynamics].filter((x) => x != null).map(percent);
  return parts.reduce((sum, x) => sum + x, 0) / parts.length / 100;
}

/** Judges an attempt. Without an excerpt, only speed and right notes count. `usual` comes from the verdict before. */
export function judge(groups: readonly ScoreGroup[], result: Result, excerpt: Pick<Excerpt, 'bars' | 'tempo' | 'dynamics'> | null, usual: number | null): Verdict {
  const { npm, accuracy } = result;
  if (!excerpt) return { scores: { npm, accuracy, tempo: null, dynamics: null, total: null }, pace: null, usual };
  const tempo = tempoScore(groups, result.times, excerpt.bars, excerpt.tempo);
  const dynamics = dynamicScore(groups, result.levels, excerpt.dynamics, usual);
  const parts = { accuracy, tempo: tempo?.accuracy ?? null, dynamics: dynamics?.accuracy ?? null };
  return {
    scores: { npm, ...parts, total: totalAccuracy(parts) },
    pace: tempo?.pace ?? null,
    usual: dynamics?.usual ?? usual,
  };
}

/** The number to put on the page. */
export function figure({ key, unit }: Metric, scores: Scores): number | null {
  const x = scores[key];
  return x == null ? null : unit ? percent(x) : Math.round(x);
}

/** This many improvements in a row are a streak. */
export const STREAK = 3;

export interface Trend {
  change: 'first' | 'better' | 'same' | 'worse';
  /** How far the last figure is from the one before. */
  by: number;
  /** Improvements in a row. */
  streak: number;
}

/**
 * Compares the last figure with the one before it. The same figure again neither adds to a streak nor ends it. Only
 * `perfect` can't be improved on, so repeating that counts as another improvement.
 */
export function trend(figures: readonly number[], perfect = Infinity): Trend {
  let [change, by, streak]: [Trend['change'], number, number] = ['first', 0, 0];
  for (let i = 1; i < figures.length; i++) {
    const [before, now] = [figures[i - 1]!, figures[i]!];
    change = now > before || now >= perfect ? 'better' : now < before ? 'worse' : 'same';
    by = Math.abs(now - before);
    streak = change === 'better' ? streak + 1 : change === 'worse' ? 0 : streak;
  }
  return { change, by, streak };
}
