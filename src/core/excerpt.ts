import type { Dynamics, Tempo } from './expression.ts';
import { groupNotes, type ScoreGroup, type ScoreNote } from './score.ts';

/** What the page needs to know to offer an excerpt. */
export interface ExcerptInfo {
  id: string;
  /** 1 (beginner) to 10 (virtuoso). */
  level: number;
  title: string;
  composer: string;
  /** Movement or passage, if the title alone doesn't say. */
  part?: string;
  /** Key presses in the excerpt. */
  keys: number;
  /** Where the engraving came from. */
  source: string;
}

export interface Excerpt extends ExcerptInfo {
  mei: string;
  /** Where the bar lines are, from the one that opens the first bar to the one at the end. */
  bars: number[];
  tempo: Tempo[];
  dynamics: Dynamics;
  notes: ScoreNote[];
  ornaments: { from: number; to: number; midi: number[] }[];
}

/** Grace notes come before the note they lead to. In quick music that can be before the note before it as well. */
const GRACE_EARLY = 1 / 4;
const SAME_TIME = 1 / 48;

/** The score as the follower wants it. */
export function groupsOf(excerpt: Pick<Excerpt, 'notes' | 'ornaments'>): ScoreGroup[] {
  const groups = groupNotes(excerpt.notes);
  for (const { from, to, midi } of excerpt.ornaments) {
    const early = from === to ? GRACE_EARLY : 0;
    for (const g of groups) if (g.onset >= from - early && (g.onset < to || g.onset === from)) g.ornaments = [...(g.ornaments ?? []), ...midi];
  }
  return groups;
}

/** For each group, the first one that is no more than a bar behind it. */
export function aBarBack(groups: readonly ScoreGroup[], bars: readonly number[]): number[] {
  const lengths = bars.slice(1).map((at, i) => at - bars[i]!);
  return groups.map((g) => {
    const bar = bars.findLastIndex((at) => at <= g.onset + SAME_TIME);
    // The first bar, the last and one split by a repeat sign may be shorter than the rest.
    const back = Math.max(...[bar - 1, bar, bar + 1].map((b) => lengths[b] ?? 0));
    return groups.findIndex((x) => x.onset >= g.onset - back - SAME_TIME);
  });
}

export function levelName(level: number): string {
  if (level <= 3) return 'beginner';
  if (level <= 6) return 'intermediate';
  return level <= 8 ? 'advanced' : 'virtuoso';
}
