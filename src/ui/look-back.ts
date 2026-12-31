import type { Tempo } from '../core/expression.ts';
import { figure, METRICS, type Metric, type Mode, type Scores } from '../core/scores.ts';
import type { Result } from '../core/take.ts';
import type { PastResult } from '../store.ts';
import { el, svg } from './dom.ts';

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface Attempt {
  title: string;
  mode: Mode;
  result: Result;
  scores: Scores;
  /** Speed as a share of the marked tempo, which is `tempo`. */
  pace: number | null;
  tempo: readonly Tempo[];
}

/**
 * What there is to know about an attempt, next to earlier ones. `past` holds those in the same mode and at the same level.
 * `save` is called to save the recording.
 */
export function lookBack({ title, mode, result, scores, pace, tempo }: Attempt, past: readonly PastResult[], save: () => void): Node[] {
  const notes = [`${result.correct} of ${result.total} right`, result.missed ? `${result.missed} missed` : '', result.wrong.length ? `${result.wrong.length} wrong` : ''].filter(Boolean).join(', ');
  const rests = Math.round(result.rests);
  const time = rests ? `${clock(result.seconds - rests)}, plus ${rests} s of rests` : clock(result.seconds);
  const marked = tempo.length === 1 ? tempo[0]!.bpm : null;
  const facts: [string, string][] = [
    ['Notes', notes],
    ['Time', time],
    ...(mode === 'read' ? ([['Notes per minute', String(Math.round(scores.npm))]] as [string, string][]) : []),
    ...(pace == null ? [] : ([['Tempo', marked ? `${Math.round(pace * marked)}, marked ${marked}` : `${Math.round(pace * 100)}% of the marked one`]] as [string, string][])),
  ];
  const saving = el('button', { class: 'quiet', type: 'button' }, 'Save recording');
  saving.addEventListener('click', save);
  return [
    el('div', { class: 'facts' }, el('h1', {}, title), el('dl', {}, ...facts.map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value)))), saving),
    el('div', { class: 'past' }, ...(result.complete ? chart(METRICS[mode][0], past) : [el('p', { class: 'note' }, 'This attempt stopped before the end, so it doesn’t count.')])),
  ];
}

const W = 340;
const H = 118;
const PAD = { left: 38, right: 44, top: 14, bottom: 8 };
const SHOWN = 20;

/** The most important figure over the latest attempts, the newest one last. */
function chart(metric: Metric, past: readonly PastResult[]): Node[] {
  const runs = past.slice(-SHOWN).map((r) => ({ ...r, value: figure(metric, r) ?? 0 }));
  const last = runs.length - 1;
  if (last < 1) return [el('p', { class: 'note' }, 'Finish another test at this level to see how you are getting on.')];
  const values = runs.map((r) => r.value);
  const best = Math.max(...values);
  const top = metric.unit ? 100 : niceCeiling(best);
  const x = (i: number) => PAD.left + (i * (W - PAD.left - PAD.right)) / last;
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom);
  const say = (v: number) => `${v}${metric.unit}`;

  const tip = el('p', { class: 'tip', hidden: true });
  const cross = svg('line', { class: 'cross', y1: PAD.top, y2: H - PAD.bottom, visibility: 'hidden' });
  const drawing = svg(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `${metric.name} in your last ${runs.length} attempts at this level, from ${say(values[0]!)} to ${say(values[last]!)}. Best ${say(best)}.` },
    ...[0, top / 2, top].flatMap((v) => [svg('line', { class: 'grid', x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v) }), svg('text', { class: 'tick', x: PAD.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, say(v))]),
    cross,
    svg('polyline', { class: 'line', points: values.map((v, i) => `${x(i)},${y(v)}`).join(' ') }),
    ...values.map((v, i) => svg('circle', { class: 'dot', cx: x(i), cy: y(v), r: i === last ? 5 : 4 })),
    svg('text', { class: 'end', x: x(last) + 10, y: y(values[last]!) + 5 }, say(values[last]!)),
  );
  const others = METRICS[runs[0]!.mode].slice(1);
  const rest = (r: PastResult) => others.map((m) => `${m.name.toLowerCase()} ${figure(m, r) ?? '–'}${m.unit}`).join(', ');
  drawing.addEventListener('pointermove', (e) => {
    const box = drawing.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const i = Math.min(last, Math.max(0, Math.round(((at - PAD.left) / (W - PAD.left - PAD.right)) * last)));
    cross.setAttribute('x1', String(x(i)));
    cross.setAttribute('x2', String(x(i)));
    cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.replaceChildren(el('b', {}, say(values[i]!)), ` ${rest(runs[i]!)}, ${when(runs[i]!.at)}`);
    // Centred on the dot, but never past the edge of the chart.
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, (x(i) / W) * box.width))}px`;
  });
  drawing.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  });

  const all = METRICS[runs[0]!.mode];
  const rows = [...runs].reverse().map((r) => el('tr', {}, el('td', {}, when(r.at)), ...all.map((m) => el('td', {}, `${figure(m, r) ?? '–'}${m.unit}`))));
  return [
    el('p', { class: 'past-title' }, `${metric.name} at level ${runs[last]!.level}`, el('span', {}, `Best ${say(best)}`)),
    el('div', { class: 'plot' }, drawing, tip),
    el('details', {}, el('summary', {}, 'Show as a table'), el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'When'), ...all.map((m) => el('th', {}, m.name)))), el('tbody', {}, ...rows))),
  ];
}

function niceCeiling(v: number): number {
  const steps = [20, 40, 60, 80, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000];
  return steps.find((s) => s >= v * 1.05) ?? Math.ceil(v / 1000) * 1000;
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
