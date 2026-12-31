import { addUp, intervalName, keysName, KINDS, weakest, type IntervalLog, type Kind, type WeakInterval } from '../core/intervals.ts';
import { ENOUGH_TIMES, percent } from '../core/scores.ts';
import { pastIntervals } from '../store.ts';
import { el } from './dom.ts';
import { printed } from './printed.ts';
import { swatch } from './reminder.ts';
import { capital, since, tests } from './words.ts';

const ABOUT: Record<Kind, string> = {
  melodic: 'From one note to the next in the same hand',
  harmonic: 'Between neighbouring notes that one hand strikes together',
};

/** The intervals that go wrong most often over all tests, melodic ones next to harmonic ones. */
export function intervalSection(): HTMLElement {
  const entries = pastIntervals();
  const count = entries.reduce((sum, e) => sum + e.tests, 0);
  const log = addUp(entries);
  const from = !count ? 'Every test you finish from now on counts here, in either mode.' : `Your least accurate intervals in ${count === 1 ? 'your first test' : `all ${tests(count)} ${since(entries[0]!.at)}, in both modes`}.`;
  const lit = KINDS.some((kind) => weakest(kind, log, 1).length) ? ' The first of each list is highlighted in the score on the Test page.' : '';
  return el(
    'section',
    { class: 'intervals', 'aria-labelledby': 'intervals-title' },
    el('h2', { id: 'intervals-title' }, 'Most common interval mistakes'),
    el('p', { class: 'note' }, `${from} An interval is listed once it has come up ${ENOUGH_TIMES} times.${lit}`),
    ...(count ? [el('div', { class: 'kinds' }, ...KINDS.map((kind) => list(kind, log)))] : []),
  );
}

function list(kind: Kind, log: IntervalLog): HTMLElement {
  const worst = weakest(kind, log);
  const enough = Object.values(log[kind]).some(([asked]) => asked >= ENOUGH_TIMES);
  return el(
    'div',
    {},
    el('h3', {}, swatch(kind), capital(kind)),
    el('p', { class: 'note' }, ABOUT[kind]),
    worst.length ? el('ol', {}, ...worst.map(row)) : el('p', { class: 'none' }, enough ? 'No mistakes so far.' : `None has come up ${ENOUGH_TIMES} times yet.`),
  );
}

/** One interval, with a picture of the last time it went wrong. */
function row(w: WeakInterval): HTMLElement {
  const [midi, step, toMidi, toStep] = w.slips.at(-1)!;
  return el(
    'li',
    {},
    printed([{ midi, step }, { midi: toMidi, step: toStep }], { chord: w.kind === 'harmonic', staff: 26 }),
    el('div', {}, el('b', {}, capital(intervalName(w.kind, w))), el('p', {}, `Right ${w.right} of ${w.asked} times${mostly(w)}`)),
    el('strong', {}, `${percent(w.right / w.asked)}%`),
  );
}

/** What was most often played instead, if the same thing happened more than once. */
function mostly({ kind, semitones, slips }: WeakInterval): string {
  // Leaps of over two octaves all go by one name, so there is nothing to tell apart.
  const instead = slips.flatMap(([, , , , played]) => (played == null || played === semitones || Math.abs(played) > 24 ? [] : [played]));
  const [most] = [...Map.groupBy(instead, (x) => x)].sort(([, a], [, b]) => b.length - a.length);
  if (!most || most[1].length < 2) return '';
  const [played, { length }] = most;
  const turned = kind === 'melodic' && played * semitones < 0 ? (played > 0 ? ' up' : ' down') : '';
  return `, ${length === 2 ? 'twice' : `${length} times`} played as ${keysName(played)}${turned}`;
}
