import { describe, expect, test } from 'vitest';
import type { Marking } from '../src/core/marking.ts';
import { restingIn } from '../src/core/rests.ts';
import type { ScoreGroup } from '../src/core/score.ts';
import { summarise } from '../src/core/take.ts';
import { scoreOf } from './helpers.ts';

// Four phrases of three notes, with a rest before the second and the last.
let onset = -1;
const groups: ScoreGroup[] = scoreOf([60], [62], [64], [65], [67], [69], [71], [72], [74], [76], [77], [79]).map((g, i) => {
  const rest = i === 3 || i === 9 ? 1 : 0;
  onset += 1 + rest;
  return { ...g, onset, ...(i % 3 === 0 && { first: true }), ...(rest && { rest }) };
});
const BEAT = 0.5;
/** When each note is struck by a player who holds rests for `held` beats and takes `longer` seconds to begin a phrase. */
function timesOf({ held = 1, longer = 0 }): number[] {
  let now = 1;
  return groups.map(({ first, rest = 0 }, i) => (now += i ? BEAT + rest * held * BEAT + (first ? longer : 0) : 0));
}
const right = (times: (number | null)[]): Marking => ({ marks: times.map((t) => [t == null ? 'missed' : 'hit']), times, struck: times.map((t) => [t]), wrong: [] });

describe('a rest', () => {
  test.each([['kept', 1], ['cut short', 0.4], ['skipped', 0]])('makes no difference to the speed if it is %s', (_, held) => {
    const { npm, seconds, rests } = summarise(groups, right(timesOf({ held })));
    expect(npm).toBeCloseTo((12 * 60) / (11 * BEAT));
    expect(rests).toBeCloseTo(2 * held * BEAT);
    expect(seconds).toBeCloseTo(11 * BEAT + rests);
  });

  test('takes no time off a player who is slow to begin a phrase', () => {
    expect(restingIn(groups, timesOf({ held: 0, longer: 0.3 }))).toBeCloseTo(0);
    expect(restingIn(groups, timesOf({ held: 1, longer: 0.3 }))).toBeCloseTo(2 * BEAT);
  });

  test('is no excuse for a longer wait', () => {
    expect(restingIn(groups, timesOf({ held: 3 }))).toBeCloseTo(2 * BEAT);
  });

  test('is left out as well when the notes around it were missed', () => {
    const times: (number | null)[] = timesOf({ held: 1 });
    times[2] = times[3] = times[4] = times[9] = null;
    expect(restingIn(groups, times)).toBeCloseTo(2 * BEAT);
  });

  test('means nothing in an excerpt, where the tempo counts', () => {
    const excerpt = scoreOf([60], [62], [64]).map((g, i) => ({ ...g, onset: 3 * i }));
    expect(restingIn(excerpt, [0, 3, 9])).toBe(0);
  });
});
