import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { groupsOf, type Excerpt } from '../src/core/excerpt.ts';
import { addUp, countIntervals, idOf, inNeed, intervalName, intervalsIn, intervalsWithin, keysName, sizeName, weakest, type Interval, type IntervalLog } from '../src/core/intervals.ts';
import type { Mark, WrongNote } from '../src/core/marking.ts';
import { read } from '../src/core/phrases.ts';
import { groupNotes, LETTERS, noteName, WHITE_KEYS, type ScoreNote } from '../src/core/score.ts';

/**
 * A bar of music from words, one string for each voice of a hand. `C4` is a crotchet, `C4:2` a minim, `C4+E4` a chord, `~C4`
 * a note that is only held on, `-` a rest and `.` a gap with nothing printed.
 */
function bar(upper: string[], lower: string[] = []) {
  const notes: ScoreNote[] = [];
  const write = (voice: string, name: string) => {
    let onset = 0;
    return voice.split(' ').map((word, i) => {
      const [what, dur = '4'] = word.split(':') as [string, string?];
      const at = onset;
      onset += 4 / Number(dur);
      if (what === '-' || what === '.') return what === '-' ? `<rest dur="${dur}"/>` : '';
      const chord = what.includes('+');
      const heads = what.split('+').map((one, k) => {
        const [, tie, letter, sign, octave] = /^(~?)([A-G])([#b]?)(\d)$/.exec(one)!;
        const id = `${name}-${i}-${k}`;
        const midi = 12 * (Number(octave) + 1) + WHITE_KEYS[LETTERS.indexOf(letter!)]! + ({ '#': 1, b: -1 }[sign!] ?? 0);
        if (!tie) notes.push({ id, midi, onset: at, bar: 1 });
        return `<note xml:id="${id}"${chord ? '' : ` dur="${dur}"`} oct="${octave}" pname="${letter!.toLowerCase()}"/>`;
      });
      return chord ? `<chord dur="${dur}">${heads.join('')}</chord>` : heads[0];
    });
  };
  const staves = [upper, lower].map((voices, s) => `<staff n="${s + 1}">${voices.map((v, i) => `<layer n="${4 * s + i + 1}">${write(v, `n${s}${i}`).join('')}</layer>`).join('')}</staff>`);
  return { mei: `<measure n="1">${staves.join('')}</measure>`, groups: groupNotes(notes) };
}

const intervals = (...hands: [string[], string[]?]) => {
  const { mei, groups } = bar(...hands);
  return intervalsIn(mei, groups);
};
const said = (list: readonly Interval[], kind: Interval['kind']) => list.filter((i) => i.kind === kind).map((i) => `${noteName(i.midi)} ${intervalName(kind, i)}`);

describe('melodic intervals', () => {
  test('go from note to note in each hand, by the way they are spelled', () => {
    expect(said(intervals(['C4 E4 Eb4 F#4'], ['C3 G2']), 'melodic')).toEqual(['C4 major 3rd up', 'E4 chromatic semitone down', 'E♭4 augmented 2nd up', 'C3 perfect 4th down']);
    // The same keys as the last one, but not the same interval.
    expect(said(intervals(['Eb4 Gb4']), 'melodic')).toEqual(['E♭4 minor 3rd up']);
  });

  test('stay in their voice', () => {
    expect(said(intervals(['G4 A4', 'E4 C4']), 'melodic')).toEqual(['G4 major 2nd up', 'E4 major 3rd down']);
  });

  test('take the top of a chord in the right hand and the bottom in the left', () => {
    expect(said(intervals(['C4+E4 D4+F4'], ['C3+G3 D3+A3']), 'melodic')).toEqual(['E4 minor 2nd up', 'C3 major 2nd up']);
  });

  test('leave out notes that are struck again or only held on', () => {
    expect(said(intervals(['C4 C4 D4']), 'melodic')).toEqual(['C4 major 2nd up']);
    expect(said(intervals(['C4:2 ~C4:2 D4']), 'melodic')).toEqual(['C4 major 2nd up']);
  });

  test('carry on over a short rest and not over a long one, whether that is printed or not', () => {
    expect(said(intervals(['C4 - D4']), 'melodic')).toHaveLength(1);
    expect(said(intervals(['C4 - - D4']), 'melodic')).toEqual([]);
    expect(said(intervals(['G4 A4 B4 G4', 'C4 . D4']), 'melodic')).toHaveLength(4);
    expect(said(intervals(['G4 A4 B4 G4', 'C4 . . D4']), 'melodic')).toHaveLength(3);
  });
});

describe('harmonic intervals', () => {
  test('are between neighbours in a chord, from the bottom up', () => {
    expect(said(intervals(['G4+C4+E4']), 'harmonic')).toEqual(['C4 major 3rd', 'E4 minor 3rd']);
  });

  test('are found between voices, but not between hands', () => {
    expect(said(intervals(['E4', 'C4'], ['C3']), 'harmonic')).toEqual(['C4 major 3rd']);
  });
});

test('a phrase has the intervals that will be found in it once it is printed', () => {
  // In the right hand the melody is on top and in the left at the bottom. The last note is only in the left.
  const phrase = read('C4/C3 E4+G4/G2+D3 F4/ /Bb2').map((beat) => beat[0]!);
  expect(intervalsWithin(phrase).map(({ kind, ...i }) => `${kind} ${intervalName(kind, i)}`)).toEqual([
    'melodic perfect 5th up', 'melodic major 2nd down', 'harmonic minor 3rd',
    'melodic perfect 4th down', 'melodic minor 3rd up', 'harmonic perfect 5th',
  ]);
});

test('names go by the lines and spaces and by the keys', () => {
  const names = [[1, 2], [1, 1], [1, 3], [2, 2], [3, 6], [4, 6], [4, 7], [4, 8], [5, 9], [6, 9], [6, 10], [7, 12], [7, 11], [8, 14], [9, 15], [11, 19], [14, 24], [15, 26], [0, 1]].map(([steps, semitones]) => sizeName({ steps: steps!, semitones: semitones! }));
  expect(names).toEqual([
    'major 2nd', 'minor 2nd', 'augmented 2nd', 'diminished 3rd', 'augmented 4th', 'diminished 5th', 'perfect 5th', 'augmented 5th', 'major 6th', 'diminished 7th', 'minor 7th',
    'octave', 'diminished octave', 'major 9th', 'minor 10th', 'perfect 12th', 'leap of two octaves', 'leap of over two octaves', 'chromatic semitone',
  ]);
  expect(intervalName('melodic', { steps: -5, semitones: -9 })).toBe('major 6th down');
  expect(intervalName('harmonic', { steps: 5, semitones: 9 })).toBe('major 6th');
  // What was played instead has no spelling.
  expect([0, 6, 7, -12, 11].map(keysName)).toEqual(['the same note', 'a tritone', 'a perfect 5th', 'an octave', 'a major 7th']);
});

test('every excerpt has intervals that join two notes of the score, and none twice', () => {
  const folder = new URL('../src/excerpts/', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f !== 'index.json')) {
    const excerpt = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as Excerpt;
    const groups = groupsOf(excerpt);
    const all = intervalsIn(excerpt.mei, groups);
    expect(all.length, file).toBeGreaterThan(10);
    for (const { kind, semitones, steps, midi, from, to } of all) {
      const [a, b] = [from, to].map(([g, k]) => groups[g]!.keys[k]!.midi) as [number, number];
      expect([a, b - a], file).toEqual([midi, semitones]);
      expect(kind === 'melodic' ? to[0] > from[0] : to[0] === from[0] && semitones > 0, file).toBe(true);
      // Nothing in these pieces is altered by more than two sharps or flats.
      expect(Math.abs(semitones - (steps * 12) / 7), file).toBeLessThan(3);
    }
  }
});

describe('what came of them', () => {
  const marking = (marks: Mark[][], wrong: [midi: number, group: number, key: number | null][] = []) => ({ marks, wrong: wrong.map(([midi, group, key]): WrongNote => ({ midi, group, key, time: 1, confidence: 1 })) });

  test('a melodic one counts if its first note was right, since the hand was in the right place', () => {
    const steps = intervals(['C4 G4 E4 F4']);
    expect(countIntervals(steps, marking([['hit'], ['missed'], ['hit'], ['hit']])).melodic).toEqual({ '4,7': [1, 0, [60, 28, 67, 32]], '1,1': [1, 1] });
  });

  test('a harmonic one counts if either note was right', () => {
    const chord = intervals(['C4+E4+G4']);
    expect(countIntervals(chord, marking([['missed', 'hit', 'hit']])).harmonic).toEqual({ '2,4': [1, 0, [60, 28, 64, 30]], '2,3': [1, 1] });
    expect(countIntervals(chord, marking([['missed', 'missed', 'hit']])).harmonic).toEqual({ '2,3': [1, 0, [64, 30, 67, 32]] });
  });

  test('a wrong note says what was played instead', () => {
    // F where G was asked for, then C where B was, then a chord with D at the bottom instead of C.
    const { melodic } = countIntervals(intervals(['C4 G4 C5 B4']), marking([['hit'], ['wrong'], ['hit'], ['wrong']], [[65, 1, 0], [72, 3, 0]]));
    expect(melodic).toEqual({ '4,7': [1, 0, [60, 28, 67, 32, 5]], '-1,-1': [1, 0, [72, 35, 71, 34, 0]] });
    expect(countIntervals(intervals(['C4+E4']), marking([['wrong', 'hit']], [[62, 0, 0]])).harmonic).toEqual({ '2,4': [1, 0, [60, 28, 64, 30, 2]] });
  });

  test('all leaps of over two octaves count as one', () => {
    const up = countIntervals(intervals(['C2 D4', 'C2 C6']), marking([['hit'], ['hit', 'missed']])).melodic;
    expect(up).toEqual({ '15,25': [2, 1, [36, 14, 84, 42]] });
    expect(idOf({ kind: 'melodic', steps: 15, semitones: 25 })).toBe(idOf({ kind: 'melodic', steps: 28, semitones: 48 }));
    expect(idOf({ kind: 'melodic', steps: 15, semitones: 25 })).not.toBe(idOf({ kind: 'melodic', steps: -28, semitones: -48 }));
  });
});

describe('the weakest', () => {
  const log = (melodic: IntervalLog['melodic']): IntervalLog => ({ melodic, harmonic: {} });

  test('are found by adding up all the tests', () => {
    const sum = addUp([log({ '1,2': [6, 5, [60, 28, 62, 29]] }), log({ '1,2': [7, 6, [62, 29, 64, 30, 3]], '2,4': [1, 1] })]);
    expect(sum).toEqual(log({ '1,2': [13, 11, [60, 28, 62, 29], [62, 29, 64, 30, 3]], '2,4': [1, 1] }));
    expect(weakest('melodic', sum)).toEqual([{ kind: 'melodic', steps: 1, semitones: 2, asked: 13, right: 11, slips: [[60, 28, 62, 29], [62, 29, 64, 30, 3]] }]);
    expect(weakest('harmonic', sum)).toEqual([]);
  });

  test('come in order of accuracy, ten at most, once they have come up ten times', () => {
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i + 1},${2 * i + 1}`, [100, 80 + i, [60, 28, 62, 29]]]));
    const found = weakest('melodic', log({ ...many, '-1,-2': [9, 0, [60, 28, 58, 27]], '-2,-4': [10, 5, [60, 28, 56, 26]], '-3,-5': [50, 50] }));
    expect(found.map((w) => [w.steps, w.right])).toEqual([[-2, 5], ...Array.from({ length: 9 }, (_, i) => [i + 1, 80 + i])]);
  });

  test('remember only the latest mistakes', () => {
    const tests = Array.from({ length: 40 }, (_, i) => log({ '1,2': [2, 1, [40 + i, 20, 42 + i, 21]] }));
    const { melodic } = addUp(tests);
    const [asked, right, ...slips] = melodic['1,2']!;
    expect([asked, right, slips.length, slips.at(-1)![0]]).toEqual([80, 40, 24, 79]);
  });
});

describe('what needs practice', () => {
  const log = (melodic: IntervalLog['melodic'], harmonic: IntervalLog['harmonic'] = {}): IntervalLog => ({ melodic, harmonic });
  const ids = (tests: IntervalLog[]) => inNeed(tests).map(idOf);

  test('comes in order of how often it goes wrong, and one slip on something rare is not much', () => {
    expect(ids([log({ '1,2': [40, 36], '2,4': [1, 0], '3,5': [20, 10], '4,7': [30, 30] }, { '2,3': [30, 20] })])).toEqual(['melodic 3,5', 'harmonic 2,3', 'melodic 2,4', 'melodic 1,2']);
    expect(ids([])).toEqual([]);
  });

  test('goes by the latest thirty tests, so that whatever has been learned is left alone', () => {
    const [bad, good] = [log({ '3,5': [4, 1] }), log({ '3,5': [4, 4] })];
    expect(ids([bad, ...Array<IntervalLog>(29).fill(good)])).toEqual(['melodic 3,5']);
    expect(ids([bad, ...Array<IntervalLog>(30).fill(good)])).toEqual([]);
  });
});
