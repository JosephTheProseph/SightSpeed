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
  notes: ScoreNote[];
  ornaments: { from: number; to: number; midi: number[] }[];
}

/** The score as the follower wants it. */
export function groupsOf(excerpt: Pick<Excerpt, 'notes' | 'ornaments'>): ScoreGroup[] {
  const groups = groupNotes(excerpt.notes);
  for (const o of excerpt.ornaments) {
    for (const g of groups) if (g.onset >= o.from && (g.onset < o.to || g.onset === o.from)) g.ornaments = [...(g.ornaments ?? []), ...o.midi];
  }
  return groups;
}

export function levelName(level: number): string {
  if (level <= 3) return 'beginner';
  if (level <= 6) return 'intermediate';
  return level <= 8 ? 'advanced' : 'virtuoso';
}
