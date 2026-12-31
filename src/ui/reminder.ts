import type { Kind } from '../core/intervals.ts';
import { el } from './dom.ts';

export interface Reminder {
  kind: Kind;
  /** What the interval is called, such as "major 6th up". */
  name: string;
  /** Whether it comes up in the score. */
  here: boolean;
}

/** The colour that a kind of interval is highlighted in. */
export const swatch = (kind: Kind): HTMLElement => el('i', { class: `swatch ${kind}` });

/** Says which intervals are highlighted in the score, and why. There is one of each kind at most. */
export function reminder(on: boolean, weak: readonly Reminder[]): (Node | string)[] {
  if (!on) return ['Your weakest intervals are not highlighted.'];
  if (!weak.length) return ['Your weakest intervals will be highlighted here as soon as some stand out.'];
  const [here, away] = [weak.filter((w) => w.here), weak.filter((w) => !w.here)];
  const both = (list: readonly Reminder[]) => list.flatMap((w, i) => [i ? ' and ' : '', ...(w.here ? [swatch(w.kind)] : []), el('b', {}, w.name), ` (${w.kind})`]);
  if (here.length === 2) return ['Your weakest intervals, ', ...both(here), ', are highlighted to remind you to focus on them.'];
  if (away.length === 2) return ['Your weakest intervals, ', ...both(away), ', are not in this score.'];
  const one = ({ kind, name }: Reminder, noun = 'interval') => [`Your weakest ${kind} ${noun}, `, el('b', {}, name)];
  return [
    ...here.flatMap((w) => [swatch(w.kind), ...one(w), ', is highlighted to remind you to focus on it. ']),
    ...away.flatMap((w) => [...one(w, here.length ? 'one' : 'interval'), ', is not in this score.']),
  ];
}
