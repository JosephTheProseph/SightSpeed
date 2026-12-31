import { KEYS, LOWEST_MIDI } from '../core/picker.ts';
import { noteName } from '../core/score.ts';
import { svg } from './dom.ts';

const BLACK = new Set([1, 3, 6, 8, 10]);
const WHITE_KEYS = 52;

/** Where a key is on the keyboard. */
export interface KeyPlace {
  /** The middle of the key, from left to right. */
  x: number;
  black: boolean;
}

/** An 88-key keyboard. Its keys can be lit up for a moment or coloured in. The Test page never shows it. */
export class Keyboard {
  readonly element: SVGElement;
  readonly keys = new Map<number, SVGElement>();
  readonly places = new Map<number, KeyPlace>();
  readonly width: number;
  readonly height: number;

  /** `white` is the width of a white key. */
  constructor(white = 10, height = 42) {
    const layers: Record<'white' | 'black', SVGElement[]> = { white: [], black: [] };
    let x = 0;
    for (let midi = LOWEST_MIDI; midi < LOWEST_MIDI + KEYS; midi++) {
      const black = BLACK.has(midi % 12);
      const [width, long] = black ? [white * 0.6, height * 0.62] : [white, height];
      const left = black ? x - width / 2 : x;
      const key = svg('rect', { x: left, y: 0, width, height: long, class: black ? 'black' : 'white' });
      layers[black ? 'black' : 'white'].push(key);
      this.keys.set(midi, key);
      this.places.set(midi, { x: left + width / 2, black });
      if (!black) x += white;
    }
    this.width = WHITE_KEYS * white;
    this.height = height;
    this.element = svg('svg', { viewBox: `-1 -1 ${this.width + 2} ${height + 2}`, class: 'keyboard', 'aria-hidden': 'true' }, ...layers.white, ...layers.black);
  }

  light(midi: number): void {
    const key = this.keys.get(midi);
    key?.classList.add('on');
    setTimeout(() => key?.classList.remove('on'), 900);
  }

  /** Has the browser show each key's name when the pointer rests on it. */
  name(): this {
    for (const [midi, key] of this.keys) key.append(svg('title', {}, noteName(midi)));
    return this;
  }
}
