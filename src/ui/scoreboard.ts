import { figure, METRICS, STREAK, trend, type Metric, type Mode, type Scores } from '../core/scores.ts';
import { el } from './dom.ts';

/**
 * Shows the key figures of the latest attempt. If it has `just` ended they light up: green for better than the one before,
 * red for worse, and gold for a streak. `attempts` are those in this mode and at this level, the latest at the end.
 */
export function showScores(board: HTMLElement, mode: Mode, attempts: readonly Scores[], just: boolean): void {
  const tiles = METRICS[mode].map((metric) => tile(metric, attempts, just));
  // Tiles that stay as they are may still be lighting up.
  if (tiles.length === board.children.length && tiles.every((t, i) => t.isEqualNode(board.children[i]!))) return;
  board.classList.remove('flash');
  board.replaceChildren(...tiles);
}

/** Draws the eye to the scoreboard for a moment. */
export function flash(board: HTMLElement): void {
  board.classList.remove('flash');
  // Asking for its size makes the browser take note that the class was gone, so that the animation runs again.
  void board.offsetWidth;
  board.classList.add('flash');
}

function tile(metric: Metric, attempts: readonly Scores[], just: boolean): Node {
  const figures = attempts.map((a) => figure(metric, a));
  const now = figures.at(-1) ?? null;
  const { change, by, streak } = trend(figures.filter((f) => f != null), metric.unit ? 100 : Infinity);
  const gold = change === 'better' && streak >= STREAK;
  const [look, note, spoken = note] = !attempts.length
    ? ['plain', 'no result yet']
    : !just
      ? ['plain', 'last time']
      : now == null
        ? ['plain', 'too little to go by']
        : gold
          ? ['gold', `current streak: ${streak}!`]
          : change === 'better'
            ? ['better', by ? `▲ ${by}` : 'perfect again', `${by} better than last time`]
            : change === 'worse'
              ? ['worse', `▼ ${by}`, `${by} worse than last time`]
              : ['plain', change === 'first' ? 'first result' : 'same as last time'];
  return el(
    'div',
    { class: 'tile', 'data-look': look },
    el('dt', {}, metric.name),
    el('dd', {}, el('b', {}, now == null ? '–' : `${now}${metric.unit}`), el('span', { 'aria-label': spoken }, note)),
  );
}
