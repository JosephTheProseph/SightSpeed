/** "3 tests", "1 test" or "2 more tests" */
export const tests = (n: number, kind = ''): string => `${n} ${kind}${kind && ' '}${n === 1 ? 'test' : 'tests'}`;
/** "today", or "since 30 December" */
export function since(at: string): string {
  const first = new Date(at);
  return first.toDateString() === new Date().toDateString() ? 'today' : `since ${first.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;
}
export const capital = (words: string): string => words[0]!.toUpperCase() + words.slice(1);
