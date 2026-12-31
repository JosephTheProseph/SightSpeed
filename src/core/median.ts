/** The middle value, or 0 if there is none. */
export function median(x: readonly number[]): number {
  const s = x.toSorted((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0;
}
