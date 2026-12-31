import { levelName } from '../core/excerpt.ts';
import { FORECAST_AHEAD, FORECAST_FROM, LATEST } from '../core/progress.ts';
import { noteName } from '../core/score.ts';
import { figure, METRICS, type Mode } from '../core/scores.ts';
import { ENOUGH_TESTS, keySpeeds, LATEST_TESTS, slowest, type KeySpeed } from '../core/slow-keys.ts';
import { library } from '../library.ts';
import { allResults, deleteProgress, pastSteps, saveSettings, type PastResult, type Settings } from '../store.ts';
import { byId, el, svg } from './dom.ts';
import { engrave } from './engraver.ts';
import { heatKeyboard, inWords } from './heat-keyboard.ts';
import { when } from './look-back.ts';
import { progressChart, type Extras } from './progress-chart.ts';
import { sureToDelete } from './start-over.ts';
import { styleCalled } from './styles.ts';

/** Rows of the table before it asks to show the rest. */
const ROWS = 12;
const MODES = { speed: 'Speed', read: 'Read' } as const;
const titles = new Map(library.map((e) => [e.id, e.title]));

const tests = (n: number, kind = '') => `${n} ${kind}${kind && ' '}${n === 1 ? 'test' : 'tests'}`;
const and = (words: readonly string[]) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** Everything the log says about how a player is getting on. */
export class StatsPage {
  private mode: Mode = 'speed';
  /** Null for all levels. */
  private level: number | null = null;
  private readonly settings: Settings;
  private readonly main = byId('stats-main');
  private readonly levels = byId<HTMLSelectElement>('stats-level');
  /** Called once a player's progress has been deleted. */
  onStartOver: () => void = () => {};

  constructor(settings: Settings) {
    this.settings = settings;
    for (const mode of ['speed', 'read'] as const) {
      byId(`stats-${mode}`).addEventListener('change', () => {
        this.mode = mode;
        this.draw();
      });
    }
    this.levels.addEventListener('change', () => {
      this.level = Number(this.levels.value) || null;
      this.draw();
    });
    byId('start-over').addEventListener('click', () => void this.startOver());
  }

  private async startOver(): Promise<void> {
    const { length } = allResults();
    if (!(await sureToDelete(byId<HTMLDialogElement>('sure'), length === 1 ? 'Your test' : `All ${tests(length)}`))) return;
    deleteProgress();
    this.onStartOver();
    this.draw();
    this.main.querySelector('a')?.focus();
  }

  /** Reads the log again and shows the tests of a mode, or of the other one if there are none. */
  open(mode: Mode): void {
    const other = mode === 'speed' ? 'read' : 'speed';
    const log = allResults();
    this.mode = !log.some((r) => r.mode === mode) && log.some((r) => r.mode === other) ? other : mode;
    this.draw();
  }

  private draw(): void {
    const log = allResults();
    const all = log.filter((r) => r.mode === this.mode);
    const counts = [...Map.groupBy(all, (r) => r.level)].sort(([a], [b]) => a - b);
    if (!counts.some(([level]) => level === this.level)) this.level = null;
    const chosen = all.filter((r) => this.level == null || r.level === this.level);

    byId<HTMLInputElement>(`stats-${this.mode}`).checked = true;
    this.levels.replaceChildren(
      el('option', { value: '' }, `All levels (${tests(all.length)})`),
      ...counts.map(([level, runs]) => el('option', { value: level, selected: level === this.level }, `Level ${level}, ${levelName(level)} (${tests(runs.length)})`)),
    );
    this.levels.disabled = !all.length;
    byId('stats-about').textContent = log.length ? totals(log) : 'Every test you finish is kept here.';
    byId('start-over').hidden = !log.length;
    this.main.replaceChildren(...(chosen.length ? this.charts(chosen, counts.map(([level]) => level)) : [this.nothingYet()]), keys(), ...(chosen.length ? [table(this.mode, chosen)] : []));
  }

  private charts(runs: readonly PastResult[], levels: readonly number[]): Node[] {
    const { mode } = this;
    const about = (r: PastResult) => [mode === 'read' && titles.get(r.excerpt ?? ''), `level ${r.level}`, when(r.at)].filter(Boolean).join(', ');
    const mixed = this.level == null && levels.length > 1;
    const charts = el('div', { class: 'charts' });
    const draw = () => charts.replaceChildren(...METRICS[mode].map((metric) => progressChart(metric, runs, about, this.settings)));
    draw();
    return [
      el(
        'section',
        { class: 'progress-of', 'aria-label': `${MODES[mode]} tests` },
        legend(runs.length, this.settings, draw),
        ...(mixed ? [el('p', { class: 'note' }, `Levels ${and(levels.map(String))} are mixed here. Scores drop as the music gets harder, so pick one level above for a fair comparison.`)] : []),
        charts,
      ),
    ];
  }

  private nothingYet(): Node {
    return el(
      'section',
      { class: 'empty' },
      el('h2', {}, `No ${MODES[this.mode]} tests yet`),
      el('p', {}, `Finish one and it shows up here. ${FORECAST_FROM} tests are enough for a forecast of the next ${FORECAST_AHEAD}.`),
      el('a', { class: 'button', href: '#test' }, 'Go to the test'),
    );
  }
}

/** "57 tests since 30 December, 1 h 12 min of playing" */
function totals(log: readonly PastResult[]): string {
  const minutes = Math.round(log.reduce((sum, r) => sum + r.seconds, 0) / 60);
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  const time = [hours && `${hours} h`, (rest || !hours) && `${Math.max(1, rest)} min`].filter(Boolean).join(' ');
  const first = new Date(log[0]!.at);
  const since = first.toDateString() === new Date().toDateString() ? 'today' : `since ${first.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;
  return `${tests(log.length)} ${since}, ${time} of playing`;
}

/** What the marks in the charts stand for, with a switch for everything but the dots. There is none for the forecast until there is one. */
function legend(count: number, settings: Settings, changed: () => void): HTMLElement {
  const sample = (width: number, ...marks: SVGElement[]) => svg('svg', { viewBox: `0 0 ${width} 16`, width, height: 16, 'aria-hidden': 'true' }, ...marks);
  const lever = (which: keyof Extras, name: string, ...marks: SVGElement[]) => {
    const input = el('input', { type: 'checkbox', role: 'switch', checked: settings[which] });
    input.addEventListener('change', () => {
      settings[which] = input.checked;
      saveSettings(settings);
      changed();
    });
    return el('label', { class: 'switch' }, input, sample(34, ...marks), name);
  };
  const missing = FORECAST_FROM - count;
  return el(
    'ul',
    { class: 'legend' },
    el('li', {}, sample(12, svg('circle', { class: 'dot', cx: 6, cy: 8, r: 5 })), 'One test'),
    el('li', {}, lever('joined', 'Line from test to test', svg('polyline', { class: 'joined', points: '1,12 9,5 17,10 25,3 33,7' }))),
    el('li', {}, lever('bestFit', count > LATEST ? `Line of best fit through the last ${LATEST}` : 'Line of best fit', svg('line', { class: 'fit', x1: 2, x2: 32, y1: 8, y2: 8 }))),
    missing > 0
      ? el('li', { class: 'later' }, `A forecast of the next ${FORECAST_AHEAD} starts after ${tests(missing, 'more')}`)
      : el(
          'li',
          {},
          lever('forecast', 'Predicted improvement based on current progress.', svg('rect', { class: 'range', x: 0, y: 1, width: 34, height: 14, rx: 2 }), svg('line', { class: 'ahead', x1: 2, x2: 32, y1: 8, y2: 8 })),
          el('span', { class: 'later' }, 'Four out of five tests should come out in the shaded range.'),
        ),
  );
}

// --- Slow keys -------------------------------------------------------------------------------------------------------

function keys(): Node {
  const log = pastSteps();
  const latest = log.slice(-LATEST_TESTS);
  const speeds = keySpeeds(latest);
  const worst = slowest(log);
  const missing = ENOUGH_TESTS - log.length;
  const from = log.length === 1 ? 'your first Speed test' : `your ${latest.length < log.length ? 'last ' : ''}${tests(latest.length, 'Speed')}`;
  return el(
    'section',
    { class: 'slow-keys', 'aria-labelledby': 'slow-keys-title' },
    el('h2', { id: 'slow-keys-title' }, 'Keys that slow you down'),
    el(
      'p',
      { class: 'note' },
      !log.length
        ? `The keyboard warms up with your next Speed test: the darker a key, the more time it costs you. After ${ENOUGH_TESTS} tests your three slowest notes are highlighted in the score as well.`
        : `From ${from}. The darker a key, the more time it costs you, because it takes longer to find or is often missed. ${missing > 0 ? `After ${tests(missing, 'more')} your three slowest notes are highlighted in the score as well.` : worst.length ? 'The ones with a flag are highlighted in the score on the Test page.' : 'No key stands out as slow at the moment.'}`,
    ),
    heatKeyboard(speeds, worst),
    el(
      'div',
      { class: 'scale', 'aria-hidden': 'true' },
      el('span', {}, 'As quick as the rest'),
      el('i', {}),
      el('span', {}, 'Slows you down most'),
      el('span', { class: 'blank' }, 'Too few notes to tell'),
    ),
    ...(worst.length ? [el('ol', { class: 'worst' }, ...worst.map(card))] : []),
    ...(speeds.length ? [el('details', {}, el('summary', {}, 'Show every key as a table'), keyTable(speeds))] : []),
  );
}

/** One of the slowest notes, as it looks in a score. */
function card(speed: KeySpeed): HTMLElement {
  const picture = el('div', { class: 'printed', 'aria-hidden': 'true' });
  const options = { adjustPageWidth: true, pageMarginTop: 15, pageMarginBottom: 15, pageMarginLeft: 0, pageMarginRight: 0 };
  engrave(onStaff(speed.midi), styleCalled('modern'), { staff: 32, width: 400, options })
    .then((drawn) => (picture.innerHTML = drawn ?? ''))
    .catch(() => {});
  const words = inWords(speed);
  return el('li', {}, picture, el('div', {}, el('b', {}, noteName(speed.midi)), el('p', {}, words[0]!.toUpperCase() + words.slice(1))));
}

/** A single crotchet on the staff it is usually printed on. */
function onStaff(midi: number): string {
  const [, letter, sign] = /^(.)([♯♭]?)/.exec(noteName(midi))!;
  const accid = sign && ` accid="${sign === '♯' ? 's' : 'f'}"`;
  const clef = midi >= 60 ? 'shape="G" line="2"' : 'shape="F" line="4"';
  return `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score><scoreDef><staffGrp><staffDef n="1" lines="5"><clef ${clef}/></staffDef></staffGrp></scoreDef><section><measure n="1" right="invis"><staff n="1"><layer n="1"><note dur="4" oct="${Math.floor(midi / 12) - 1}" pname="${letter!.toLowerCase()}"${accid}/></layer></staff></measure></section></score></mdiv></body></music></mei>`;
}

function keyTable(speeds: readonly KeySpeed[]): HTMLElement {
  const percent = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}%`;
  return el(
    'table',
    {},
    el('thead', {}, el('tr', {}, ...['Key', 'Time compared with your other notes', 'Right', 'Asked for'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...speeds.map((k) => el('tr', {}, el('td', {}, noteName(k.midi)), el('td', {}, k.right ? percent(Math.round(k.slower * 100)) : '–'), el('td', {}, String(k.right)), el('td', {}, String(k.asked))))),
  );
}

// --- The log ---------------------------------------------------------------------------------------------------------

function table(mode: Mode, runs: readonly PastResult[]): Node {
  const metrics = METRICS[mode];
  const latest = [...runs].reverse();
  const row = (r: PastResult, i: number) =>
    el(
      'tr',
      {},
      el('td', {}, String(runs.length - i)),
      el('td', {}, when(r.at)),
      el('td', {}, String(r.level)),
      ...(mode === 'read' ? [el('td', {}, titles.get(r.excerpt ?? '') ?? '–')] : []),
      ...metrics.map((m) => el('td', {}, `${figure(m, r) ?? '–'}${figure(m, r) == null ? '' : m.unit}`)),
    );
  const body = el('tbody', {}, ...latest.slice(0, ROWS).map(row));
  const more = el('button', { class: 'quiet', type: 'button' }, `Show all ${latest.length}`);
  more.addEventListener('click', () => {
    body.append(...latest.slice(ROWS).map((r, i) => row(r, i + ROWS)));
    more.remove();
  });
  return el(
    'section',
    { class: 'log', 'aria-labelledby': 'log-title' },
    el('h2', { id: 'log-title' }, 'Every test'),
    el('p', { class: 'note' }, 'All the tests you finished, the latest at the top. Ones that were broken off don’t count.'),
    el(
      'div',
      { class: 'wide' },
      el('table', {}, el('thead', {}, el('tr', {}, ...['Test', 'When', 'Level', ...(mode === 'read' ? ['Piece'] : []), ...metrics.map((m) => m.name)].map((h) => el('th', {}, h)))), body),
    ),
    ...(latest.length > ROWS ? [more] : []),
  );
}
