import type { Marking } from './marking.ts';
import { median } from './median.ts';
import type { ScoreGroup } from './score.ts';

/**
 * Seconds of a Speed test that went by in rests. The microphone can't hear whether a rest was kept, so this goes by the time
 * it took to go on. Whatever that is longer than the player usually takes to begin a phrase was the rest, up to its full
 * length. Without those seconds, it comes to much the same whether a player keeps the rests or plays straight on.
 */
export function restingIn(groups: readonly ScoreGroup[], times: Marking['times']): number {
  const played = times.flatMap((time, group) => (time == null ? [] : [{ time, group }]));
  const steps = played.slice(1).map(({ time, group }, i) => {
    const passed = groups.slice(played[i]!.group + 1, group + 1);
    const begun = passed.filter((g) => g.first).length;
    return { took: time - played[i]!.time, begun, within: passed.length - begun, rests: passed.reduce((sum, g) => sum + (g.rest ?? 0), 0) };
  });
  const usual = (begun: number, within: number) => median(steps.filter((s) => !s.rests && s.begun === begun && s.within === within).map((s) => s.took));
  const [begin, beat] = [usual(1, 0) || usual(0, 1), usual(0, 1) || usual(1, 0)];
  return steps.reduce((sum, { took, begun, within, rests }) => sum + Math.min(rests * beat, Math.max(0, took - begun * begin - within * beat)), 0);
}
