import { LETTERS, type Pitch, type Step } from './phrases.ts';
import type { ScoreNote } from './score.ts';

export interface Metre {
  /** The time signature. */
  count: number;
  unit: number;
  /** Crotchets in a bar, and the ones that carry weight. */
  beats: number;
  strong: readonly number[];
}

/** The first two are the ones that beginners know. */
export const METRES: readonly Metre[] = [
  { count: 4, unit: 4, beats: 4, strong: [0, 2] },
  { count: 3, unit: 4, beats: 3, strong: [0] },
  { count: 2, unit: 2, beats: 4, strong: [0, 2] },
  { count: 5, unit: 4, beats: 5, strong: [0, 3] },
  { count: 6, unit: 4, beats: 6, strong: [0, 3] },
];

/** Whole bars in one key and one time. */
export interface Section {
  metre: Metre;
  /** Key signature as a count of sharps, or of flats below zero. */
  key: number;
  /** What is struck on each crotchet, or null for a rest. */
  beats: (Step | null)[];
}

const SIGN: Record<number, string> = { 0: 'n', 1: 's', [-1]: 'f', 2: 'x', [-2]: 'ff' };
const CROTCHET = ' dur="4"';
/** Rests of two beats and of three. */
const LONG_RESTS: Record<number, string> = { 2: '<rest dur="2"/>', 3: '<rest dur="2" dots="1"/>' };

const letterAt = (place: number) => LETTERS[place % 7]!;
const keySignature = (key: number) => `<keySig sig="${Math.abs(key)}${key > 0 ? 's' : key < 0 ? 'f' : ''}"/>`;
const timeSignature = ({ count, unit }: Metre) => `<meterSig count="${count}" unit="${unit}"/>`;
/** What the key signature does to a note: 1 for a sharp, -1 for a flat. */
const inKey = (key: number, place: number) => (key > 0 ? Number('FCGDAEB'.indexOf(letterAt(place)) < key) : -Number('BEADGCF'.indexOf(letterAt(place)) < -key));

/** Rests from one beat of a bar to another. A long one covers half the bar, or as near to half as there is. */
function rests({ beats, strong }: Metre, from: number, to: number): string {
  return strong
    .map((start, i) => {
      const end = strong[i + 1] ?? beats;
      const silent = Math.max(0, Math.min(end, to) - Math.max(start, from));
      return (silent === end - start && LONG_RESTS[silent]) || `<rest${CROTCHET}/>`.repeat(silent);
    })
    .join('');
}

/** Writes sections out as crotchets, with a double bar line and the new signatures between them. */
export function printBars(sections: readonly Section[]): { mei: string; notes: ScoreNote[] } {
  const notes: ScoreNote[] = [];
  const body: string[] = [];
  let [onset, bar] = [0, 0];
  /** What the signs in the bar before did to a place on either stave, if that went against the key. */
  let before: ReadonlyMap<number, number>[] = [new Map(), new Map()];

  sections.forEach(({ metre, key, beats }, i) => {
    const last = sections[i - 1];
    if (last) body.push(`<scoreDef>${key === last.key ? '' : keySignature(key)}${metre === last.metre ? '' : timeSignature(metre)}</scoreDef>`);
    for (let from = 0; from < beats.length; from += metre.beats) {
      const line = from + metre.beats < beats.length ? '' : ` right="${i < sections.length - 1 ? 'dbl' : 'end'}"`;
      bar++;
      const staves = [0, 1].map((s) => {
        // A sign holds until the end of the bar.
        const signs = new Map<number, number>();
        const signFor = ({ place, alter }: Pitch) => {
          const holds = signs.get(place) ?? inKey(key, place);
          // It is a kindness to say that a sign from the bar before no longer holds.
          const reminder = !signs.has(place) && (before[s]!.get(place) ?? alter) !== alter;
          signs.set(place, alter);
          return holds !== alter || reminder ? ` accid="${SIGN[alter]}"` : '';
        };
        const printed: string[] = [];
        let silent = 0;
        for (let at = 0; at < metre.beats; at++) {
          const struck = (beats[from + at]?.[s] ?? []).toSorted((x, y) => x.place - y.place);
          if (!struck.length) continue;
          const alone = struck.length === 1 ? CROTCHET : '';
          const heads = struck.map((n) => {
            const id = `n${notes.length + 1}`;
            notes.push({ id, midi: n.midi, onset: onset + at, bar });
            return `<note xml:id="${id}"${alone} oct="${Math.floor(n.place / 7)}" pname="${letterAt(n.place).toLowerCase()}"${signFor(n)}/>`;
          });
          printed.push(rests(metre, silent, at), alone ? heads[0]! : `<chord${CROTCHET}>${heads.join('')}</chord>`);
          silent = at + 1;
        }
        printed.push(silent ? rests(metre, silent, metre.beats) : '<mRest/>');
        return { signs, mei: `<staff n="${s + 1}"><layer n="1">${printed.join('')}</layer></staff>` };
      });
      body.push(`<measure n="${bar}"${line}>${staves.map((s) => s.mei).join('')}</measure>`);
      before = staves.map(({ signs }) => new Map([...signs].filter(([place, alter]) => alter !== inKey(key, place))));
      onset += metre.beats;
    }
  });

  const { key, metre } = sections[0]!;
  const staff = (n: number, clef: string) => `<staffDef n="${n}" lines="5"><clef ${clef}/>${keySignature(key)}${timeSignature(metre)}</staffDef>`;
  const mei = `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score><scoreDef><staffGrp bar.thru="true"><grpSym symbol="brace"/>${staff(1, 'shape="G" line="2"')}${staff(2, 'shape="F" line="4"')}</staffGrp></scoreDef><section>${body.join('')}</section></score></mdiv></body></music></mei>`;
  return { mei, notes };
}
