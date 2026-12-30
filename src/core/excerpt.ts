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

/** Grace notes come before the note they lead to. In quick music that can be before the note before it as well. */
const GRACE_EARLY = 1 / 4;

/** The score as the follower wants it. */
export function groupsOf(excerpt: Pick<Excerpt, 'notes' | 'ornaments'>): ScoreGroup[] {
  const groups = groupNotes(excerpt.notes);
  for (const { from, to, midi } of excerpt.ornaments) {
    const early = from === to ? GRACE_EARLY : 0;
    for (const g of groups) if (g.onset >= from - early && (g.onset < to || g.onset === from)) g.ornaments = [...(g.ornaments ?? []), ...midi];
  }
  return groups;
}

export function levelName(level: number): string {
  if (level <= 3) return 'beginner';
  if (level <= 6) return 'intermediate';
  return level <= 8 ? 'advanced' : 'virtuoso';
}
