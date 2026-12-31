import { describe, expect, test } from 'vitest';
import { Coach } from '../src/core/coach.ts';
import { levelAt, type Dynamics } from '../src/core/expression.ts';
import { scoreOf } from './helpers.ts';

/** Two and a half minutes at a crotchet a second, with a note for each hand on every beat. */
const GROUPS = scoreOf(...Array.from({ length: 150 }, (_, i) => [60 + (i % 5), 48 + (i % 7)]));
const ANDANTE = [{ onset: 0, beat: 1, bpm: 60 }];
/** p for a minute, then f. */
const SWELL: Dynamics = [[0, 2], [60, 2], [60, 5]];

interface Player {
  /** Seconds taken over each beat. */
  beat?: (i: number) => number;
  /** How loud each beat is, as a level. */
  level?: (i: number) => number;
  /** What this player was known to play at ppp, in dB. */
  usual?: number | null;
}

/** What somebody gets to hear while they play, and after how many seconds. */
function told({ beat = () => 1, level = (i) => levelAt(SWELL, i), usual = null }: Player, dynamics = SWELL): string[] {
  let end = 0;
  const times = GROUPS.map((_, i) => (i ? (end += beat(i - 1)) : 0));
  const coach = new Coach(GROUPS, { tempo: ANDANTE, dynamics }, usual);
  const said: string[] = [];
  for (let now = 0; now < end; now += 0.2) {
    const next = times.findIndex((t) => t > now);
    const advice = coach.advise(now, times.map((t) => (t <= now ? t : null)), times.map((t, i) => GROUPS[i]!.keys.map(() => (t <= now ? -60 + 4 * level(i) : null))), next < 0 ? GROUPS.length - 1 : next);
    if (advice) said.push(`${advice} ${Math.round(now)}`);
  }
  return said;
}
const words = (said: string[]) => said.map((s) => s.replace(/ \d+$/, ''));
const seconds = (said: string[]) => said.map((s) => Number(s.split(' ').at(-1)));

test('leaves whoever follows the score in peace, and whoever nearly does', () => {
  expect(told({})).toEqual([]);
  expect(told({ beat: () => 1.3, level: (i) => levelAt(SWELL, i) + (i % 2) })).toEqual([]);
  expect(told({ beat: () => 0.75, level: (i) => 3.5 + (levelAt(SWELL, i) - 3.5) / 2 })).toEqual([]);
});

describe('tempo', () => {
  test('says when somebody is far too slow, soon and then less and less often', () => {
    const said = told({ beat: () => 1.6 });
    expect(new Set(words(said))).toEqual(new Set(['Too slow!']));
    const [first, ...more] = seconds(said);
    expect(first).toBeGreaterThan(4);
    expect(first).toBeLessThan(12);
    expect(more.map((t) => t - first!)).toEqual([20, 60, 140].map((after) => expect.closeTo(after, -0.5)));
  });

  test('says when somebody is far too fast', () => {
    expect(words(told({ beat: () => 0.6 }))).toEqual(['Too fast!', 'Too fast!', 'Too fast!']);
  });

  test('does not mind a stop to find the next notes', () => {
    expect(told({ beat: (i) => (i % 30 === 29 ? 6 : 1) })).toEqual([]);
  });

  test('says it again to somebody who took the advice and then forgot it', () => {
    const said = told({ beat: (i) => (i < 15 || i > 40 ? 1.6 : 1) });
    expect(words(said).slice(0, 2)).toEqual(['Too slow!', 'Too slow!']);
    // The second time is about the stretch from beat 41 on, which begins after 50 seconds.
    expect(seconds(said)[1]).toBeGreaterThan(50);
    expect(seconds(said)[1]).toBeLessThan(62);
  });

  test('does not take it for an answer when there is too little to go by for a while', () => {
    // At four seconds a beat, sometimes only one beat ends within the last six seconds.
    const said = told({ beat: () => 4 });
    expect(said.length).toBeLessThanOrEqual(5);
  });
});

describe('dynamics', () => {
  test('says when a loud passage is played softly, and the other way round', () => {
    const said = told({ level: (i) => 7 - levelAt(SWELL, i), usual: -60 });
    expect(words(said).slice(0, 2)).toEqual(['Too loud!', 'Too loud!']);
    expect(said.filter((s) => s.startsWith('Too quiet!')).length).toBeGreaterThan(0);
    expect(said.every((s) => s.startsWith('Too quiet!') === seconds([s])[0]! > 60)).toBe(true);
  });

  test('says when somebody plays everything alike', () => {
    expect(seconds(told({ level: () => 4 }))[0]).toBeGreaterThan(60);
    expect(new Set(words(told({ level: () => 4 })))).toEqual(new Set(['Too quiet!']));
  });

  test('gives somebody time to change with the marking', () => {
    // f comes a beat or two late.
    expect(told({ level: (i) => (i < 62 ? 2 : 5) })).toEqual([]);
  });

  test('needs to know the player to tell that a whole piece is too loud', () => {
    const SOFT: Dynamics = [[0, 1]];
    expect(told({ level: () => 5 }, SOFT)).toEqual([]);
    expect(words(told({ level: () => 5, usual: -60 }, SOFT))[0]).toBe('Too loud!');
    expect(told({ level: () => 2, usual: -60 }, SOFT)).toEqual([]);
  });
});

test('says one thing at a time, and never twice within eight seconds', () => {
  const said = told({ beat: () => 1.7, level: (i) => 7 - levelAt(SWELL, i), usual: -60 });
  const at = seconds(said);
  expect(new Set(words(said)).size).toBeGreaterThan(1);
  expect(Math.min(...at.slice(1).map((t, i) => t - at[i]!))).toBeGreaterThanOrEqual(8);
});
