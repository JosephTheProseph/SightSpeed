import { LETTERS, WHITE_KEYS } from '../core/score.ts';
import { el } from './dom.ts';
import { engrave } from './engraver.ts';
import { styleCalled } from './styles.ts';

/** A key and its place on the staff. See stepOf. */
export interface Placed {
  midi: number;
  step: number;
}

const ACCIDENTALS: Record<number, string> = { [-2]: 'ff', [-1]: 'f', 1: 's', 2: 'x' };

/** Pictures are drawn one by one, with a frame in between, so that a page full of them doesn't hold anything up. */
let queue: Promise<void> = Promise.resolve();

/** A few crotchets as they look in a score, one after another or as a chord. The staff is so many pixels high. */
export function printed(notes: readonly Placed[], { chord = false, staff = 32 } = {}): HTMLElement {
  const picture = el('div', { class: 'printed', 'aria-hidden': 'true' });
  const options = { adjustPageWidth: true, pageMarginTop: 15, pageMarginBottom: 15, pageMarginLeft: 0, pageMarginRight: 0 };
  queue = queue
    .then(async () => {
      await new Promise(requestAnimationFrame);
      // By now there may be others in its place.
      if (picture.isConnected) picture.innerHTML = (await engrave(onStaff(notes, chord), styleCalled('modern'), { staff, width: 400, options })) ?? '';
    })
    .catch(() => {});
  return picture;
}

/** The notes on the staff that they are usually printed on. */
function onStaff(notes: readonly Placed[], chord: boolean): string {
  const duration = 'dur="4"';
  const heads = notes.map(({ midi, step }) => {
    const [octave, letter] = [Math.floor(step / 7), step % 7];
    const accidental = ACCIDENTALS[midi - 12 * (octave + 1) - WHITE_KEYS[letter]!];
    return `<note ${chord ? '' : `${duration} `}oct="${octave}" pname="${LETTERS[letter]!.toLowerCase()}"${accidental ? ` accid="${accidental}"` : ''}/>`;
  });
  const middleC = 28;
  const clef = notes.reduce((sum, n) => sum + n.step, 0) / notes.length >= middleC ? 'shape="G" line="2"' : 'shape="F" line="4"';
  const music = chord ? `<chord ${duration}>${heads.join('')}</chord>` : heads.join('');
  return `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score><scoreDef><staffGrp><staffDef n="1" lines="5"><clef ${clef}/></staffDef></staffGrp></scoreDef><section><measure n="1" right="invis"><staff n="1"><layer n="1">${music}</layer></staff></measure></section></score></mdiv></body></music></mei>`;
}
