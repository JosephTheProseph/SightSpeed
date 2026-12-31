import { axis, forecast, FORECAST_AHEAD, LATEST, lineOfBestFit } from '../core/progress.ts';
import { figure, type Metric } from '../core/scores.ts';
import type { PastResult, Settings } from '../store.ts';
import { el, fitted, svg } from './dom.ts';

const HEIGHT = 280;
const PAD = { left: 46, top: 14, bottom: 46 };
/** The first few attempts are drawn as if there were this many, so that the chart fills up from the left. */
const ROOM_FOR = 10;
/** A straight line through two dots says nothing. */
const FIT_FROM = 3;
/** Room that a figure needs along the lower edge. */
const LABEL_WIDTH = 52;
/** Closer together than this, dots run into each other. They go behind the line then, which could not be seen otherwise. */
const CLOSE = 6;

/** Which of these a player wants to see besides the dots. */
export type Extras = Pick<Settings, 'joined' | 'bestFit' | 'forecast'>;

/**
 * One figure over a row of attempts, the latest at the end: a dot for each, joined by a faint line, the line of best fit, and
 * what to expect of the next ones once there are enough. `about` says what else there is to know about an attempt.
 */
export function progressChart(metric: Metric, attempts: readonly PastResult[], about: (attempt: PastResult) => string, extras: Extras): HTMLElement {
  const figures = attempts.map((a) => figure(metric, a));
  const known = figures.filter((f) => f != null);
  const say = (v: number) => `${v}${metric.unit}`;
  const [latest, best] = [figures.at(-1), Math.max(...known)];
  const plot = el('div', { class: 'plot' });
  if (known.length) fitted(plot, (width) => draw(plot, width, metric, attempts, figures, about, extras));
  return el(
    'figure',
    { class: 'progress' },
    el('figcaption', {}, el('h2', {}, metric.name), el('p', {}, ...(known.length ? ['Latest ', el('b', {}, latest == null ? '–' : say(latest)), ' Best ', el('b', {}, say(best))] : []))),
    plot,
    ...outlook(metric, figures, extras.forecast).map((line) => el('p', { class: 'outlook' }, line)),
  );
}

/** The trend in words, and the forecast if it is wanted. */
export function outlook({ unit }: Metric, figures: readonly (number | null)[], predict: boolean): string[] {
  const known = figures.filter((f) => f != null).length;
  if (!known) return ['There is nothing to show yet.'];
  if (known < FIT_FROM) return ['The line of best fit starts with the third test.'];
  const fit = lineOfBestFit(figures)!;
  const most = unit ? 100 : Infinity;
  // The first few tests say how far they got, and not how far ten would.
  const [span, during] = figures.length < FORECAST_AHEAD ? [figures.length - 1, `in ${figures.length} tests`] : [FORECAST_AHEAD, `every ${FORECAST_AHEAD} tests`];
  const gain = fit.sure ? Math.round(fit.slope * span) : 0;
  const lately = figures.length > LATEST ? 'lately' : 'so far';
  const lines = [gain ? `${gain > 0 ? 'Getting better' : 'Going down'} ${lately}, by about ${Math.abs(gain)}${unit && (Math.abs(gain) === 1 ? ' point' : ' points')} ${during}.` : `Holding steady ${lately}.`];
  const then = predict && forecast(figures, most).at(-1);
  if (!then) return lines;
  const [now, soon] = [Math.round(Math.min(most, Math.max(0, fit.at(figures.length - 1)))), Math.round(then.likely)];
  const [from, to] = [now, soon].map((v) => `${v}${unit}`);
  const next = `in the next ${FORECAST_AHEAD} tests`;
  if (!gain || soon === now) lines.push(`Predicted: about ${to} ${next}, much the same as now.`);
  else lines.push(`Predicted: from about ${from} ${gain > 0 ? '' : 'down '}to about ${to} ${next}.`);
  return lines;
}

function draw(plot: HTMLElement, width: number, metric: Metric, attempts: readonly PastResult[], figures: readonly (number | null)[], about: (attempt: PastResult) => string, extras: Extras): void {
  const most = metric.unit ? 100 : Infinity;
  const say = (v: number) => `${Math.round(v)}${metric.unit}`;
  const known = figures.filter((f) => f != null);
  const fit = known.length < FIT_FROM ? null : lineOfBestFit(figures);
  const ahead = extras.forecast ? forecast(figures, most) : [];
  const count = figures.length;
  const within = (v: number) => Math.min(most, Math.max(0, v));

  const lines = axis([...known, ...ahead.flatMap((p) => [p.low, p.high])], most);
  const [low, high] = [lines[0]!, lines.at(-1)!];
  const floor = HEIGHT - PAD.bottom;
  const slots = Math.max(ROOM_FOR, count + ahead.length);
  // The forecast ends in a figure, which stands beside the chart.
  const right = width - (ahead.length ? 52 : 8);
  const slot = (right - PAD.left) / slots;
  const x = (i: number) => PAD.left + (i + 0.5) * slot;
  const y = (v: number) => floor - ((v - low) / (high - low)) * (floor - PAD.top);
  const radius = Math.max(2.5, Math.min(4.5, slot * 0.7));
  const close = slot < CLOSE;

  const cross = svg('line', { class: 'cross', y1: PAD.top, y2: floor, visibility: 'hidden' });
  const last = ahead.at(-1);
  // The forecast sets off from the end of the line of best fit, and its range covers the rest of the chart.
  const from = fit && { attempt: count - 1, likely: within(fit.at(count - 1)) };
  const edge = (side: 1 | -1) => [count - 0.5, ...ahead.map((p) => p.attempt), slots - 0.5].map((a) => `${x(a)},${y(within(fit!.at(a) + side * fit!.margin(a)))}`);
  const joined = svg('polyline', { class: 'joined', points: figures.flatMap((v, i) => (v == null ? [] : [`${x(i)},${y(v)}`])).join(' ') });
  const dots = figures.flatMap((v, i) => (v == null ? [] : [svg('circle', { class: 'dot', cx: x(i), cy: y(v), r: radius })]));

  const drawing = svg(
    'svg',
    { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img', tabindex: 0, 'aria-label': summary() },
    ...(last ? [svg('rect', { class: 'future', x: x(count - 0.5), y: PAD.top, width: right - x(count - 0.5), height: floor - PAD.top })] : []),
    ...lines.flatMap((v) => [svg('line', { class: 'grid', x1: PAD.left, x2: right, y1: y(v), y2: y(v) }), svg('text', { class: 'tick', x: PAD.left - 10, y: y(v) + 4, 'text-anchor': 'end' }, say(v))]),
    ...numbers(slots, slot).map((n) => svg('text', { class: 'tick', x: x(n - 1), y: floor + 20, 'text-anchor': 'middle' }, n === 1 ? 'Test 1' : String(n))),
    ...days(attempts, numbers(count, slot)).map(([n, day]) => svg('text', { class: 'tick day', x: x(n - 1), y: floor + 37, 'text-anchor': 'middle' }, day)),
    ...(last ? [svg('polygon', { class: 'range', points: [...edge(1), ...edge(-1).reverse()].join(' ') }), ...(close ? [] : [svg('text', { class: 'tick', x: x(count - 0.5) + 8, y: PAD.top + 16 }, `Next ${FORECAST_AHEAD}`)])] : []),
    cross,
    ...(extras.joined ? [joined] : []),
    ...(close ? [svg('g', { class: 'close' }, ...dots)] : []),
    ...(fit && extras.bestFit ? [svg('line', { class: 'fit', x1: x(fit.from), y1: y(within(fit.at(fit.from))), x2: x(count - 1), y2: y(within(fit.at(count - 1))) })] : []),
    ...(from && last ? [svg('polyline', { class: 'ahead', points: [from, ...ahead].map((p) => `${x(p.attempt)},${y(p.likely)}`).join(' ') }), svg('circle', { class: 'goal', cx: x(last.attempt), cy: y(last.likely), r: 4.5 }), svg('text', { class: 'end', x: x(last.attempt) + 11, y: y(last.likely) + 5 }, say(last.likely))] : []),
    ...(close ? [] : dots),
  );

  function summary(): string {
    const range = `${metric.name} in ${count} ${count === 1 ? 'test' : 'tests'}, from ${say(Math.min(...known))} to ${say(Math.max(...known))}.`;
    return `${range} ${outlook(metric, figures, extras.forecast).join(' ')} Use the arrow keys to go through them.`;
  }

  // --- Pointing at an attempt, or going through them with the arrow keys
  const tip = el('p', { class: 'tip', role: 'status', hidden: true });
  let at = -1;
  const show = (i: number) => {
    at = Math.min(count + ahead.length - 1, Math.max(0, i));
    const p = ahead[at - count];
    const v = p ? p.likely : figures[at];
    tip.hidden = false;
    tip.replaceChildren(
      el('b', {}, v == null ? '–' : p ? `About ${say(v)}` : say(v)),
      p ? ` in test ${at + 1}, likely between ${say(p.low)} and ${say(p.high)}` : ` in test ${at + 1}, ${about(attempts[at]!)}`,
    );
    for (const end of ['x1', 'x2']) cross.setAttribute(end, String(x(at)));
    cross.setAttribute('visibility', 'visible');
    dots.forEach((d) => d.classList.toggle('on', Number(d.getAttribute('cx')) === x(at)));
    // Over the dot, but never past the edge of the chart.
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(width - half, x(at)))}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.classList.remove('on'));
  };
  drawing.addEventListener('pointermove', (e) => show(Math.floor((e.offsetX - PAD.left) / slot)));
  drawing.addEventListener('pointerleave', hide);
  drawing.addEventListener('blur', hide);
  drawing.addEventListener('keydown', (e) => {
    const { key } = e as KeyboardEvent;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1, Escape: null }[key];
    if (to === undefined) return;
    e.preventDefault();
    if (to == null) hide();
    else show(at < 0 && key === 'ArrowLeft' ? count - 1 : to);
  });
  plot.replaceChildren(drawing, tip);
}

/** The attempts to number along the lower edge: the first, and then round ones as far apart as they need to be. */
function numbers(count: number, slot: number): number[] {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * slot >= LABEL_WIDTH) ?? 2000;
  const round = Array.from({ length: Math.floor(count / step) }, (_, i) => (i + 1) * step);
  return step === 1 || (step - 1) * slot < LABEL_WIDTH / 2 ? round : [1, ...round];
}

/** The dates to print under those numbers: one wherever the day has changed since the number before. */
function days(attempts: readonly PastResult[], at: readonly number[]): [number, string][] {
  const dates = at.map((n) => new Date(attempts[n - 1]!.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
  return at.flatMap((n, i): [number, string][] => (dates[i] === dates[i - 1] ? [] : [[n, dates[i]!]]));
}
