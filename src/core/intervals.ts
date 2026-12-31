import type { Marking } from './marking.ts';
import { stepOf, type ScoreGroup } from './score.ts';
import { ENOUGH_TIMES } from './scores.ts';

/** Melodic is from one note to the next in the same hand, and harmonic is between neighbours in a chord. */
export type Kind = 'melodic' | 'harmonic';
export const KINDS = ['melodic', 'harmonic'] as const;

/** How far apart two notes are printed, in lines and spaces, and how far apart their keys are. Below zero is down. */
export interface Distance {
  steps: number;
  semitones: number;
}

/** Where a note is in the score: the group it is struck with, and which key of that group it is. */
export type Spot = readonly [group: number, key: number];

export interface Interval extends Distance {
  kind: Kind;
  /** The first note, or the lower one: its key, and its place on the staff. See stepOf. */
  midi: number;
  step: number;
  from: Spot;
  to: Spot;
}

/** A silence of more crotchets than this breaks a melody off. */
const BREATH = 1;

const TOKENS = /<(\/?)(staff|layer|chord|note)\b([^>]*)>/g;
const attribute = (text: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(text)?.[1];
/** How many crotchets a note or a chord is held for. Tuplets are taken at face value, which is close enough here. */
const lengthOf = (text: string) => (4 / Number(attribute(text, 'dur'))) * (attribute(text, 'dots') ? 1.5 : 1);

interface Printed {
  spot: Spot;
  midi: number;
  step: number;
}

/**
 * All the intervals in a score. They are read from the engraving, because only that says which hand and voice a note
 * belongs to and how it is spelled: an augmented second is not a minor third, though it takes the same keys. In chords the
 * melody is taken to be the top note in the right hand and the bottom one in the left.
 */
export function intervalsIn(mei: string, groups: readonly ScoreGroup[]): Interval[] {
  const spots = new Map(groups.flatMap(({ keys }, g) => keys.flatMap(({ ids }, k) => ids.map((id): [string, Spot] => [id, [g, k]]))));
  const out: Interval[] = [];
  const add = (kind: Kind, a: Printed, b: Printed) => {
    const [steps, semitones] = [b.step - a.step, b.midi - a.midi];
    // The same key again is no distance at all, and from B sharp to C flat is both up and down.
    if (semitones && steps * semitones >= 0) out.push({ kind, steps, semitones, midi: a.midi, step: a.step, from: a.spot, to: b.spot });
  };

  /** What each hand strikes in each group, by its key. */
  const hands = new Map<string, Map<number, Printed>>();
  /** The last note of each voice, and when it ends. */
  const voices = new Map<string, { last: Printed | null; end: number }>();
  let voice = { last: null as Printed | null, end: 0 };
  let staff = '';
  let chord: { text: string; notes: Printed[] } | null = null;

  const strike = (notes: readonly Printed[], text: string) => {
    if (!notes.length) {
      // Nothing is struck afresh, so this holds on what came before, unless it is an ornament.
      if (!attribute(text, 'grace')) voice.end += lengthOf(text);
      return;
    }
    const next = notes.reduce((a, b) => ((staff === '1' ? b.midi > a.midi : b.midi < a.midi) ? b : a));
    const { onset } = groups[next.spot[0]]!;
    if (voice.last && onset - voice.end <= BREATH) add('melodic', voice.last, next);
    voice.last = next;
    voice.end = onset + lengthOf(text);
  };

  for (const [, closing, tag, text] of mei.matchAll(TOKENS) as Iterable<[string, string, string, string]>) {
    if (closing) {
      if (tag === 'chord') {
        strike(chord!.notes, chord!.text);
        chord = null;
      }
    } else if (tag === 'staff') staff = attribute(text, 'n')!;
    else if (tag === 'chord') chord = { text, notes: [] };
    else if (tag === 'layer') {
      const id = `${staff}/${attribute(text, 'n')}`;
      voice = voices.get(id) ?? { last: null, end: 0 };
      voices.set(id, voice);
    } else {
      const spot = spots.get(attribute(text, 'xml:id')!);
      const notes: Printed[] = [];
      if (spot) {
        const { midi } = groups[spot[0]]!.keys[spot[1]]!;
        const note = { spot, midi, step: stepOf(midi, attribute(text, 'pname')) };
        notes.push(note);
        const hand = `${spot[0]}/${staff}`;
        if (!hands.has(hand)) hands.set(hand, new Map());
        hands.get(hand)!.set(midi, note);
      }
      if (chord) chord.notes.push(...notes);
      else strike(notes, text);
    }
  }

  for (const notes of hands.values()) {
    const upwards = [...notes.values()].sort((a, b) => a.midi - b.midi);
    upwards.slice(1).forEach((note, i) => add('harmonic', upwards[i]!, note));
  }
  return out;
}

// --- Names -----------------------------------------------------------------------------------------------------------

/** Beyond two octaves one leap is much like another, so they all count as this. */
const FAR = { steps: 15, semitones: 25 };
const SIZES = ['unison', '2nd', '3rd', '4th', '5th', '6th', '7th', 'octave', '9th', '10th', '11th', '12th', '13th', '14th', '15th'];
/** Semitones in a perfect or major interval of each size, up to a seventh. */
const PLAIN = [0, 2, 4, 5, 7, 9, 11];
const PERFECT = [0, 3, 4];
/** How many steps apart two keys are usually printed. */
const USUAL_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/** "major 6th", "octave" or "augmented 2nd". Which way it goes is not said. */
export function sizeName({ steps, semitones }: Distance): string {
  const [n, keys] = [Math.abs(steps), Math.abs(semitones)];
  if (n >= FAR.steps) return 'leap of over two octaves';
  if (n === 0) return keys === 1 ? 'chromatic semitone' : 'altered unison';
  if (n === 14 && keys === 24) return 'leap of two octaves';
  const more = keys - 12 * Math.floor(n / 7) - PLAIN[n % 7]!;
  const kind = PERFECT.includes(n % 7) ? ['diminished', 'perfect', 'augmented'][more + 1] : ['diminished', 'minor', 'major', 'augmented'][more + 2];
  return n === 7 && more === 0 ? 'octave' : `${kind ?? (more > 0 ? 'doubly augmented' : 'doubly diminished')} ${SIZES[n]}`;
}

/** The same with the direction, which only a melodic one has. */
export const intervalName = (kind: Kind, d: Distance): string => `${sizeName(d)}${kind === 'melodic' ? (d.semitones > 0 ? ' up' : ' down') : ''}`;

/** What to call the distance between two keys if there is no telling how it would be printed. */
export function keysName(semitones: number): string {
  const keys = Math.abs(semitones);
  if (keys === 0) return 'the same note';
  const name = keys === 6 ? 'tritone' : sizeName({ steps: 7 * Math.floor(keys / 12) + USUAL_STEPS[keys % 12]!, semitones: keys });
  return `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

// --- What came of them -----------------------------------------------------------------------------------------------

/** A mistake: both notes as they were printed, and how many semitones were played instead, if that is known. */
export type Slip = [midi: number, step: number, toMidi: number, toStep: number, instead?: number];
/** How often an interval came up and how often it was right, and then the latest mistakes, the last one at the end. */
export type Count = [asked: number, right: number, ...slips: Slip[]];
/** Counts by "steps,semitones". */
export type Tally = Record<string, Count>;
export type IntervalLog = Record<Kind, Tally>;

/** Mistakes to remember with each count. */
const REMEMBERED = 24;

const keyOf = ({ steps, semitones }: Distance) => (Math.abs(steps) >= FAR.steps ? `${Math.sign(steps) * FAR.steps},${Math.sign(steps) * FAR.semitones}` : `${steps},${semitones}`);

/**
 * Counts what came of each interval in a test. That says something only if the hand was in the right place: a melodic one
 * counts if its first note was right, and a harmonic one if at least one of its notes was.
 */
export function countIntervals(intervals: readonly Interval[], { marks, wrong }: Pick<Marking, 'marks' | 'wrong'>): IntervalLog {
  const log: IntervalLog = { melodic: {}, harmonic: {} };
  for (const interval of intervals) {
    const { kind, midi, step, steps, semitones, from, to } = interval;
    const [first, second] = [from, to].map(([g, k]) => marks[g]![k] === 'hit');
    if (!first && (kind === 'melodic' || !second)) continue;
    const count = (log[kind][keyOf(interval)] ??= [0, 0]);
    count[0]++;
    if (first && second) count[1]++;
    else {
      const [there, gone] = first ? [midi, to] : [midi + semitones, from];
      const played = wrong.find((w) => w.group === gone[0] && w.key === gone[1])?.midi;
      count.push([midi, step, midi + semitones, step + steps, ...(played == null ? [] : [kind === 'melodic' ? played - there : Math.abs(played - there)])] as Slip);
    }
  }
  return log;
}

/** Adds up what came of the intervals in any number of tests, the latest at the end. */
export function addUp(logs: readonly IntervalLog[]): IntervalLog {
  const sum: IntervalLog = { melodic: {}, harmonic: {} };
  for (const log of logs) {
    for (const kind of KINDS) {
      for (const [key, [asked, right, ...slips]] of Object.entries(log[kind])) {
        const [before, rightBefore, ...slipsBefore] = sum[kind][key] ?? [0, 0];
        sum[kind][key] = [before + asked, rightBefore + right, ...[...slipsBefore, ...slips].slice(-REMEMBERED)];
      }
    }
  }
  return sum;
}

export interface WeakInterval extends Distance {
  kind: Kind;
  asked: number;
  right: number;
  slips: Slip[];
}

/** The intervals of a kind that go wrong most often, the worst first. Those that never went wrong are left out. */
export function weakest(kind: Kind, log: IntervalLog, count = 10): WeakInterval[] {
  return Object.entries(log[kind])
    .map(([key, [asked, right, ...slips]]) => {
      const [steps, semitones] = key.split(',').map(Number) as [number, number];
      return { kind, steps, semitones, asked, right, slips };
    })
    .filter((w) => w.asked >= ENOUGH_TIMES && w.right < w.asked)
    .sort((a, b) => a.right / a.asked - b.right / b.asked || b.asked - a.asked)
    .slice(0, count);
}

/** Whether two distances are of the same kind, so that what is known about the one holds for the other. */
export const alike = (a: Distance, b: Distance): boolean => keyOf(a) === keyOf(b);
