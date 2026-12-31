import { noteName } from '../core/score.ts';
import { percent } from '../core/scores.ts';
import { badness, type KeySpeed, type Measure } from '../core/slow-keys.ts';
import { el, fitted, svg } from './dom.ts';
import { Keyboard } from './keyboard.ts';

/** Steps of the colour scale, in style.css. */
const SHADES = 7;
/** The darkest shade is for a key that costs this many notes, or goes wrong this often, unless there is a worse one. */
const DARK: Record<Measure, number> = { speed: 0.4, accuracy: 0.3 };
/** Room for the flags over the keys. */
const FLAGS = 46;
const FLAG = { width: 62, height: 24, gap: 6 };
const NAMES = 24;

/** The colour for a share of the scale, from 0 to 1. */
export function shade(share: number): string {
  const at = Math.min(1, Math.max(0, share)) * (SHADES - 1);
  const step = Math.min(SHADES - 2, Math.floor(at));
  return `color-mix(in oklab, var(--heat-${step + 2}) ${Math.round((at - step) * 100)}%, var(--heat-${step + 1}))`;
}

/** How bad a key has to be for the darkest shade. */
export const darkest = (keys: readonly KeySpeed[], by: Measure): number => Math.max(DARK[by], ...keys.map((k) => badness(k, by) ?? 0));

/** What is known about a key, in words. */
export function inWords(key: KeySpeed | undefined, by: Measure): string {
  if (!key) return 'not in any of these tests';
  const { asked, right, slower } = key;
  const share = Math.round(Math.abs(slower) * 100);
  const time = !right ? '' : share < 3 ? 'as quick as your other notes, ' : `${share}% ${slower > 0 ? 'slower' : 'quicker'} than your other notes, `;
  const times = `${right} of ${asked} ${asked === 1 ? 'time' : 'times'}`;
  return `${by === 'speed' ? `${time}right ${times}` : `${percent(right / asked)}% right, ${times}`}${badness(key, by) == null ? ', too few to tell' : ''}`;
}

/** A piano keyboard on which every key is the darker the worse it is. The `worst` ones carry a flag. */
export function heatKeyboard(played: readonly KeySpeed[], worst: readonly KeySpeed[], by: Measure): HTMLElement {
  const known = new Map(played.map((k) => [k.midi, k]));
  const dark = darkest(played, by);
  const above = worst.length ? FLAGS : 0;
  const host = el('div', { class: 'heat' });
  fitted(host, (width) => {
    const white = (width - 2) / 52;
    const keyboard = new Keyboard(white, Math.min(132, Math.max(80, white * 5)));
    const { height, keys, places } = keyboard;
    // Under the keys, so that it doesn't hide the flags.
    const tip = el('p', { class: 'tip', role: 'status', hidden: true });
    tip.style.top = `${above + height + 6}px`;

    for (const [midi, key] of keys) {
      const heat = known.has(midi) ? badness(known.get(midi)!, by) : null;
      if (heat != null) {
        key.classList.add('warm');
        key.style.fill = shade(heat / dark);
      }
      key.addEventListener('pointerenter', () => {
        tip.hidden = false;
        tip.replaceChildren(el('b', {}, noteName(midi)), ` ${inWords(known.get(midi), by)}`);
        const half = tip.offsetWidth / 2;
        tip.style.left = `${Math.max(half, Math.min(width - half, places.get(midi)!.x + 1))}px`;
      });
    }
    keyboard.element.addEventListener('pointerleave', () => (tip.hidden = true));

    // Flags of keys next to each other move apart, so that none hides another.
    const flags = worst.map((k, i) => ({ midi: k.midi, rank: i + 1, key: places.get(k.midi)!.x, x: places.get(k.midi)!.x })).sort((a, b) => a.key - b.key);
    const apart = FLAG.width + FLAG.gap;
    for (let round = 0; round < 20; round++) {
      flags.forEach((f, i) => {
        const next = flags[i + 1];
        const short = next ? apart - (next.x - f.x) : 0;
        if (short > 0) [f.x, next!.x] = [f.x - short / 2, next!.x + short / 2];
      });
      flags.forEach((f, i) => (f.x = Math.max(FLAG.width / 2 + i * apart, Math.min(width - FLAG.width / 2 - (flags.length - 1 - i) * apart, f.x))));
    }
    const pole = ({ key, x }: { key: number; x: number }) => `M${x} ${FLAG.height}V${FLAG.height + 7}L${key} ${FLAGS - 5}V${FLAGS + 4}`;
    keyboard.element.setAttribute('viewBox', `-1 ${-above - 1} ${width} ${height + above + NAMES + 2}`);
    keyboard.element.setAttribute('height', String(height + above + NAMES + 2));
    keyboard.element.append(
      svg(
        'g',
        { class: 'flags', transform: `translate(0 ${-FLAGS})` },
        ...flags.map((f) => svg('path', { class: 'pole', d: pole(f) })),
        ...flags.flatMap((f) => [
          svg('rect', { x: f.x - FLAG.width / 2, y: 0, width: FLAG.width, height: FLAG.height, rx: FLAG.height / 2 }),
          svg('text', { x: f.x, y: FLAG.height / 2 + 5, 'text-anchor': 'middle' }, svg('tspan', { class: 'rank' }, `${f.rank}`), svg('tspan', { dx: 6 }, noteName(f.midi))),
        ]),
      ),
      ...[...places].filter(([midi]) => midi % 12 === 0).map(([midi, { x }]) => svg('text', { class: 'tick', x, y: height + 17, 'text-anchor': 'middle' }, midi === 60 ? 'Middle C' : noteName(midi))),
    );
    host.replaceChildren(keyboard.element, tip);
  });
  return host;
}
