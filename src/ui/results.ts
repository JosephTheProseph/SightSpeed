import type { Result } from '../core/take.ts';
import type { PastResult } from '../store.ts';
import { el, svg } from './dom.ts';

const percent = (x: number) => `${Math.floor(x * 100)}%`;
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface ResultActions {
  again(): void;
  choose(): void;
  listen(): void;
  save(): void;
}

/** The numbers, what they mean next to earlier attempts, and what to do next. */
export function resultPanel(title: string, result: Result, past: readonly PastResult[], actions: ResultActions): Node[] {
  const extra = result.wrong.length;
  const detail = [`${result.correct} of ${result.total} right`, result.missed ? `${result.missed} missed` : '', extra ? `${extra} wrong` : ''].filter(Boolean).join(', ');
  return [
    el(
      'div',
      { class: 'figures' },
      el('h1', {}, title),
      el('p', { class: 'hero' }, el('b', {}, String(Math.round(result.npm))), el('span', {}, 'notes per minute')),
      el('dl', {}, stat('Accuracy', percent(result.accuracy)), stat('Time', clock(result.seconds)), stat('Notes', detail)),
    ),
    el('div', { class: 'past' }, ...pastScores(past)),
    el(
      'div',
      { class: 'next' },
      el('button', { class: 'primary', type: 'button', id: 'again', click: actions.again }, 'Try again'),
      el('button', { class: 'quiet', type: 'button', click: actions.choose }, 'Choose another'),
      el('button', { class: 'quiet', type: 'button', click: actions.listen }, 'Listen back'),
      el('button', { class: 'quiet', type: 'button', click: actions.save }, 'Save recording'),
    ),
  ];
}

function stat(label: string, value: string): Node {
  return el('div', {}, el('dt', {}, label), el('dd', {}, value));
}

const W = 340;
const H = 118;
const PAD = { left: 34, right: 40, top: 14, bottom: 8 };
const SHOWN = 20;

/** Notes per minute over the latest finished attempts at this level, the newest one last. */
function pastScores(past: readonly PastResult[]): Node[] {
  const runs = past.slice(-SHOWN);
  if (runs.length < 2) {
    return [el('p', { class: 'note' }, runs.length ? 'Finish another test at this level to see how your speed is changing.' : 'Play to the end for a score that counts.')];
  }
  const best = Math.max(...runs.map((r) => r.npm));
  const top = niceCeiling(best);
  const x = (i: number) => PAD.left + (i * (W - PAD.left - PAD.right)) / (runs.length - 1);
  const y = (npm: number) => H - PAD.bottom - (npm / top) * (H - PAD.top - PAD.bottom);
  const last = runs.length - 1;

  const tip = el('p', { class: 'tip', hidden: true });
  const cross = svg('line', { class: 'cross', y1: PAD.top, y2: H - PAD.bottom, visibility: 'hidden' });
  const chart = svg(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Your last ${runs.length} scores at this level, from ${Math.round(runs[0]!.npm)} to ${Math.round(runs[last]!.npm)} notes per minute. Best ${Math.round(best)}.` },
    ...[0, top / 2, top].flatMap((v) => [svg('line', { class: 'grid', x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v) }), svg('text', { class: 'tick', x: PAD.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(v))]),
    cross,
    svg('polyline', { class: 'line', points: runs.map((r, i) => `${x(i)},${y(r.npm)}`).join(' ') }),
    ...runs.map((r, i) => svg('circle', { class: i === last ? 'dot now' : 'dot', cx: x(i), cy: y(r.npm), r: i === last ? 5 : 4 })),
    svg('text', { class: 'end', x: x(last) + 10, y: y(runs[last]!.npm) + 5 }, String(Math.round(runs[last]!.npm))),
  );
  chart.addEventListener('pointermove', (e) => {
    const box = chart.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const i = Math.min(last, Math.max(0, Math.round(((at - PAD.left) / (W - PAD.left - PAD.right)) * last)));
    cross.setAttribute('x1', String(x(i)));
    cross.setAttribute('x2', String(x(i)));
    cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.replaceChildren(el('b', {}, `${Math.round(runs[i]!.npm)} NPM`), ` ${percent(runs[i]!.accuracy)} accurate, ${when(runs[i]!.at)}`);
    // Centred on the dot, but never past the edge of the chart.
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, (x(i) / W) * box.width))}px`;
  });
  chart.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  });

  const rows = [...runs].reverse().map((r) => el('tr', {}, el('td', {}, when(r.at)), el('td', {}, String(Math.round(r.npm))), el('td', {}, percent(r.accuracy))));
  return [
    el('p', { class: 'past-title' }, `Your scores at level ${runs[last]!.level}`, el('span', {}, `Best ${Math.round(best)}`)),
    el('div', { class: 'plot' }, chart, tip),
    el('details', {}, el('summary', {}, 'Show as a table'), el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'NPM'), el('th', {}, 'Accuracy'))), el('tbody', {}, ...rows))),
  ];
}

function niceCeiling(v: number): number {
  const steps = [20, 40, 60, 80, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000];
  return steps.find((s) => s >= v * 1.05) ?? Math.ceil(v / 1000) * 1000;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
