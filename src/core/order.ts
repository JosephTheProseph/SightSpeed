import type { ExcerptInfo } from './excerpt.ts';

/**
 * Picks what to play next at a level: something not seen yet if there is any, or else one of those seen longest ago.
 * It avoids another passage of the same piece straight after the last. `seen` holds ids, the latest at the end.
 */
export function nextUp(library: readonly ExcerptInfo[], level: number, current: ExcerptInfo | null, seen: readonly string[], random: () => number = Math.random): ExcerptInfo {
  const atLevel = library.filter((e) => e.level === level);
  const others = atLevel.filter((e) => e !== current);
  const different = others.filter((e) => e.title !== current?.title || e.composer !== current?.composer);
  const from = different.length ? different : others.length ? others : atLevel;
  const fresh = from.filter((e) => !seen.includes(e.id));
  const longAgo = [...from].sort((a, b) => seen.lastIndexOf(a.id) - seen.lastIndexOf(b.id)).slice(0, Math.ceil(from.length / 2));
  const choice = fresh.length ? fresh : longAgo;
  return choice[Math.floor(random() * choice.length)]!;
}
