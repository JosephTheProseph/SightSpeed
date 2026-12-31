import { groupNotes, type ScoreGroup, type ScoreNote } from './score.ts';

/** What the hands strike in an excerpt, one moment after another. */
export interface Material {
  title: string;
  composer: string;
  /** Key signature as a count of sharps, or of flats below zero. */
  key: number;
  /** "C5/C3+E3,D5/ E5/G3" is a C over a C and an E, then a D alone, and on the next beat an E over a G. */
  steps: string;
}

export interface SpeedTest {
  mei: string;
  groups: ScoreGroup[];
  key: number;
  /** Key presses. */
  keys: number;
  /** The pieces that the phrases are from, in order. */
  from: Pick<Material, 'title' | 'composer'>[];
}

interface Pitch {
  /** Its place on the staff, as a count of white keys with middle C at 28. */
  place: number;
  alter: number;
  midi: number;
}
/** What is struck on each stave, the upper one first. */
type Step = [Pitch[], Pitch[]];

/** Notes in a test, not counting those struck with others: this many at level 1, and more with each level. */
const STEPS = 28;
const MORE = 4;
/** Key presses for each of those. Every test at a level has the same, or else the figures would go up and down by luck. */
const PRESSES = 1.2;
const DENSER = 0.07;
/** Phrases to choose from each time to keep to that. */
const CHOICE = 6;
/** How often a phrase is one note long, two notes and so on. */
const LENGTHS = [0.1, 0.15, 0.25, 0.3, 0.2];
/** Tests in a key need this many pieces to choose from. */
const ENOUGH_PIECES = 5;
/** Lines that may be added above or below a stave to hold a note, up to level 7 and beyond. */
const LEDGERS = [3, 4];
/** The widest stretch for one hand, in semitones. */
const STRETCH = 14;
/** Places of the lowest and highest lines of the two staves. */
const STAVES = [[30, 38], [18, 26]] as const;

const LETTERS = 'CDEFGAB';
const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];
const ALTER: Record<string, number> = { '': 0, '#': 1, b: -1, '##': 2, bb: -2 };
const SIGN: Record<number, string> = { 0: 'n', 1: 's', [-1]: 'f', 2: 'x', [-2]: 'ff' };

function pitch(name: string): Pitch {
  const [, letter, sign, octave] = /^([A-G])(#*|b*)(\d)$/.exec(name)!;
  const i = LETTERS.indexOf(letter!);
  const alter = ALTER[sign!]!;
  return { place: 7 * Number(octave) + i, alter, midi: 12 * (Number(octave) + 1) + WHITE_KEYS[i]! + alter };
}

/** Beats, each a list of the steps that begin in it. */
const read = (steps: string): Step[][] => steps.split(' ').map((beat) => beat.split(',').map((step) => step.split('/').map((hand) => (hand ? hand.split('+').map(pitch) : [])) as Step));

const ledgers = (notes: readonly Pitch[], stave: 0 | 1) => {
  const [low, high] = STAVES[stave];
  return Math.max(0, ...notes.map((n) => Math.floor(Math.max(low - n.place, n.place - high) / 2)));
};
/** Whether one hand can strike these at once, and one eye can take them in: no F next to an F sharp. */
function handful(notes: readonly Pitch[]): boolean {
  const keys = notes.map((n) => n.midi);
  return notes.length <= 5 && Math.max(...keys) - Math.min(...keys) <= STRETCH && new Set(notes.map((n) => n.place)).size === notes.length;
}
const pressesIn = (phrase: readonly Step[]) => phrase.flat(2).length;
const same = (a: Step | undefined, b: Step | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** Every phrase of this many notes that begins on a beat, for one hand (0 is the upper) or for both. */
function phrasesIn(beats: readonly Step[][], hands: 0 | 1 | 'both', length: number, most: number): Step[][] {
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

function pick<T>(from: readonly T[], random: () => number): T | undefined {
  return from[Math.floor(random() * from.length)];
}

/** Makes up a test for Speed mode: random phrases of one to five notes from the pieces of a level, one to a bar. */
export function speedTest(pieces: readonly Material[], level: number, random: () => number = Math.random): SpeedTest {
  const near = (key: number) => pieces.filter((p) => Math.abs(p.key - key) <= 1);
  const { key } = pick(pieces.filter((p) => near(p.key).length >= Math.min(ENOUGH_PIECES, pieces.length)), random) ?? pick(pieces, random)!;
  const pool = near(key).map((piece) => ({ ...piece, beats: read(piece.steps) }));
  const most = LEDGERS[level > 7 ? 1 : 0]!;
  const length = () => {
    let left = random();
    return 1 + Math.max(0, LENGTHS.findIndex((share) => (left -= share) < 0));
  };

  const bars: Step[][] = [];
  const from: SpeedTest['from'] = [];
  const used = new Set<string>();
  const steps = STEPS + MORE * (level - 1);
  const presses = PRESSES + DENSER * (level - 1);
  let [done, pressed] = [0, 0];
  for (let tries = 0; done < steps && tries < 500; tries++) {
    const count = Math.min(steps - done, length());
    const due = presses * (done + count) - pressed;
    const off = (phrase: Step[]) => Math.abs(pressesIn(phrase) - due);
    let best: { phrase: Step[]; piece: Material } | null = null;
    for (let i = 0; i < CHOICE; i++) {
      const piece = pick(pool, random)!;
      const hands = pick([0, 1, 'both'] as const, random)!;
      const phrase = pick(phrasesIn(piece.beats, hands, count, most), random);
      // Single notes are bound to come round again. Nothing else should, and nothing should be struck twice running.
      if (!phrase || used.has(JSON.stringify(phrase)) || same(bars.at(-1)?.at(-1), phrase[0])) continue;
      if (!best || off(phrase) < off(best.phrase)) best = { phrase, piece };
    }
    if (!best) continue;
    const { phrase, piece } = best;
    if (count > 1) used.add(JSON.stringify(phrase));
    bars.push(phrase);
    from.push({ title: piece.title, composer: piece.composer });
    done += count;
    pressed += pressesIn(phrase);
  }
  const { mei, notes } = print(bars, key);
  const groups = groupNotes(notes);
  return { mei, groups, key, keys: groups.reduce((sum, g) => sum + g.keys.length, 0), from };
}

/** Writes the phrases out as crotchets, a bar to each. */
function print(bars: readonly Step[][], key: number): { mei: string; notes: ScoreNote[] } {
  const notes: ScoreNote[] = [];
  const inKey = (letter: string) => (key > 0 ? Number('FCGDAEB'.indexOf(letter) < key) : -Number('BEADGCF'.indexOf(letter) < -key));
  let onset = 0;
  const measures = bars.map((phrase, b) => {
    const bar = b + 1;
    const staves = [0, 1].map((s) => {
      // A sign holds until the end of the bar.
      const signs = new Map<number, number>();
      const steps = phrase.map((step, i) => {
        const heads = [...step[s]!].sort((x, y) => x.place - y.place).map((n) => {
          const id = `n${notes.length + 1}`;
          const letter = LETTERS[n.place % 7]!;
          notes.push({ id, midi: n.midi, onset: onset + i, bar });
          const sign = (signs.get(n.place) ?? inKey(letter)) === n.alter ? '' : ` accid="${SIGN[n.alter]}"`;
          signs.set(n.place, n.alter);
          return (dur: string) => `<note xml:id="${id}"${dur} oct="${Math.floor(n.place / 7)}" pname="${letter.toLowerCase()}"${sign}/>`;
        });
        return heads.length > 1 ? `<chord dur="4">${heads.map((h) => h('')).join('')}</chord>` : (heads[0]?.(' dur="4"') ?? '');
      });
      return `<staff n="${s + 1}"><layer n="1">${steps.join('') || '<mRest/>'}</layer></staff>`;
    });
    onset += phrase.length;
    return `<measure n="${bar}"${b === bars.length - 1 ? ' right="end"' : ''}>${staves.join('')}</measure>`;
  });
  const signature = `<keySig sig="${Math.abs(key)}${key > 0 ? 's' : key < 0 ? 'f' : ''}"/>`;
  const staff = (n: number, clef: string) => `<staffDef n="${n}" lines="5"><clef ${clef}/>${signature}</staffDef>`;
  const mei = `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score><scoreDef><staffGrp bar.thru="true"><grpSym symbol="brace"/>${staff(1, 'shape="G" line="2"')}${staff(2, 'shape="F" line="4"')}</staffGrp></scoreDef><section>${measures.join('')}</section></score></mdiv></body></music></mei>`;
  return { mei, notes };
}
