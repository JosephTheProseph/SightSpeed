import type { Excerpt, ExcerptInfo } from './core/excerpt.ts';
import index from './excerpts/index.json';

const files = import.meta.glob<Excerpt>(['./excerpts/*.json', '!./excerpts/index.json'], { import: 'default' });

/** Every excerpt on offer, easiest first. */
export const library: readonly ExcerptInfo[] = [...(index as ExcerptInfo[])].sort((a, b) => a.level - b.level);

/** Difficulty levels that have at least one excerpt. */
export const levels: readonly number[] = [...new Set(library.map((e) => e.level))];

export function openExcerpt(id: string): Promise<Excerpt> {
  const load = files[`./excerpts/${id}.json`];
  if (!load) throw new Error(`No excerpt called ${id}`);
  return load();
}
