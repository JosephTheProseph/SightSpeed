/** What the hands strike in an excerpt, one moment after another. */
export interface Material {
  title: string;
  composer: string;
  /** Key signature as a count of sharps, or of flats below zero. */
  key: number;
  /** "C5/C3+E3,D5/ E5/G3" is a C over a C and an E, then a D alone, and on the next beat an E over a G. */
  steps: string;
}

export interface Pitch {
  /** Its place on the staff, as a count of white keys with middle C at 28. */
  place: number;
  alter: number;
  midi: number;
}
/** What is struck on each stave, the upper one first. */
export type Step = [Pitch[], Pitch[]];
/** Where a phrase is printed: on the upper stave (0), the lower one, or both. */
export type Staves = 0 | 1 | 'both';

/** The widest stretch for one hand, in semitones. */
const STRETCH = 14;
/** Places of the lowest and highest lines of the two staves. */
const STAVES = [[30, 38], [18, 26]] as const;

export const LETTERS = 'CDEFGAB';
const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];
const ALTER: Record<string, number> = { '': 0, '#': 1, b: -1, '##': 2, bb: -2 };

/** The white key at a place. */
const whiteKey = (place: number) => 12 * (Math.floor(place / 7) + 1) + WHITE_KEYS[place % 7]!;

function pitch(name: string): Pitch {
  const [, letter, sign, octave] = /^([A-G])(#*|b*)(\d)$/.exec(name)!;
  const place = 7 * Number(octave) + LETTERS.indexOf(letter!);
  const alter = ALTER[sign!]!;
  return { place, alter, midi: whiteKey(place) + alter };
}

/** Beats, each a list of the steps that begin in it. */
export const read = (steps: string): Step[][] => steps.split(' ').map((beat) => beat.split(',').map((step) => step.split('/').map((hand) => (hand ? hand.split('+').map(pitch) : [])) as Step));

const ledgers = (notes: readonly Pitch[], stave: 0 | 1) => {
  const [low, high] = STAVES[stave];
  return Math.max(0, ...notes.map((n) => Math.floor(Math.max(low - n.place, n.place - high) / 2)));
};
/** Whether one hand can strike these at once, and one eye can take them in: no F next to an F sharp. */
function handful(notes: readonly Pitch[]): boolean {
  const keys = notes.map((n) => n.midi);
  return notes.length <= 5 && Math.max(...keys) - Math.min(...keys) <= STRETCH && new Set(notes.map((n) => n.place)).size === notes.length;
}
export const same = (a: Step | null | undefined, b: Step | null | undefined) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The same music in a key that is this many fifths further on, with a sharp more or a flat fewer for each. Either hand goes
 * to the octave where it needs the fewest lines above and below its stave.
 */
export function moved(beats: Step[][], fifths: number): Step[][] {
  if (!fifths) return beats;
  // A fifth is four white keys and seven semitones.
  const shift = (notes: readonly Pitch[], octaves: number) =>
    notes.map(({ place, midi }) => {
      const [to, key] = [place + 4 * fifths + 7 * octaves, midi + 7 * fifths + 12 * octaves];
      return { place: to, alter: key - whiteKey(to), midi: key };
    });
  const lines = (stave: 0 | 1, octaves: number) => beats.flat().reduce((sum, step) => sum + ledgers(shift(step[stave], octaves), stave), 0);
  const [upper, lower] = ([0, 1] as const).map((stave) => [-1, 0, 1].toSorted((a, b) => lines(stave, a) - lines(stave, b))[0]!);
  return beats.map((beat) => beat.map((step) => [shift(step[0], upper!), shift(step[1], lower!)]));
}

/** Every phrase of this many notes that begins on a beat and is easy enough to read, with no more than `most` extra lines. */
export function phrasesIn(beats: readonly Step[][], staves: Staves, length: number, most: number): Step[][] {
  return staves === 'both' ? cut(beats, 'both', length, most) : ([0, 1] as const).flatMap((hand) => cut(beats, hand, length, most)).filter((phrase) => phrase[0]![staves].length > 0);
}

/** The phrases that one hand plays (0 is the right), or that both play together. */
function cut(beats: readonly Step[][], hands: Staves, length: number, most: number): Step[][] {
  const plays = (step: Step) => (hands === 'both' ? step[0].length > 0 && step[1].length > 0 : step[hands].length > 0);
  const out: Step[][] = [];
  beats.forEach((beat, b) => {
    if (!plays(beat[0]!)) return;
    const ahead = beats.slice(b, b + 4 * length).flat();
    // One hand's notes follow each other over whatever the other does. Both hands have to go together.
    const run = hands === 'both' ? ahead.slice(0, length) : ahead.filter(plays).slice(0, length);
    if (run.length < length || !run.every(plays)) return;
    const phrase = hands === 'both' ? run : onOneStave(run.map((step) => step[hands]), hands);
    if (!phrase.every((step) => step.every((notes, s) => !notes.length || (handful(notes) && ledgers(notes, s as 0 | 1) <= most)))) return;
    // The same thing over and over is no fun to read.
    if (phrase.some((step, i) => i > 1 && same(step, phrase[i - 1]) && same(step, phrase[i - 2]))) return;
    out.push(phrase);
  });
  return out;
}

/** Puts a phrase for one hand on the stave where it is easier to read. That is its own, unless it goes far off it. */
function onOneStave(notes: Pitch[][], hand: 0 | 1): Step[] {
  const other = (1 - hand) as 0 | 1;
  const stave = ledgers(notes.flat(), other) < ledgers(notes.flat(), hand) ? other : hand;
  return notes.map((n) => (stave === 0 ? [n, []] : [[], n]));
}
