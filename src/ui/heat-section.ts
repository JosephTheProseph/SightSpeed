import { noteName, stepOf } from '../core/score.ts';
import { ENOUGH_TIMES, percent } from '../core/scores.ts';
import { ENOUGH_TESTS, keySpeeds, LATEST_TESTS, ranked, worstKeys, type KeySpeed, type Measure } from '../core/slow-keys.ts';
import { pastSteps, saveSettings, type Settings } from '../store.ts';
import { el } from './dom.ts';
import { darkest, heatKeyboard, inWords } from './heat-keyboard.ts';
import { printed } from './printed.ts';
import { capital, tests } from './words.ts';

/** Keys on a keyboard, coloured by how much time they cost or how often they go wrong, whichever is chosen. */
export function heatSection(settings: Settings): HTMLElement {
  const log = pastSteps();
  const latest = log.slice(-LATEST_TESTS);
  const keys = keySpeeds(latest);
  const title = el('h2', { id: 'heat-title' });
  const body = el('div', { class: 'of-keys' });
  const draw = () => {
    const by = settings.heat;
    const worst = worstKeys(log, by);
    title.textContent = by === 'speed' ? 'Keys that slow you down' : 'Keys you get wrong';
    body.replaceChildren(
      el('p', { class: 'note' }, about(log.length, latest.length, by)),
      heatKeyboard(keys, worst, by),
      scale(keys, by),
      ...(worst.length ? [el('ol', { class: 'worst' }, ...worst.map((k) => card(k, by)))] : []),
      ...(keys.length ? [el('details', {}, el('summary', {}, 'Show every key as a table'), table(ranked(keys, by)))] : []),
    );
  };
  const choice = (by: Measure, name: string) => {
    const input = el('input', { type: 'radio', name: 'heat', checked: settings.heat === by });
    input.addEventListener('change', () => {
      settings.heat = by;
      saveSettings(settings);
      draw();
    });
    return el('label', {}, input, el('span', {}, name));
  };
  draw();
  return el(
    'section',
    { class: 'keys', 'aria-labelledby': 'heat-title' },
    el('div', { class: 'heading' }, title, el('fieldset', { class: 'modes' }, el('legend', {}, 'What to colour the keys by'), choice('speed', 'Speed'), choice('accuracy', 'Accuracy'))),
    body,
  );
}

function about(all: number, latest: number, by: Measure): string {
  const [darker, soon] =
    by === 'speed'
      ? ['the more time it costs you, because it takes longer to find or is often missed', all < ENOUGH_TESTS ? ` After ${tests(ENOUGH_TESTS - all, all ? 'more' : '')} your three slowest notes are named below.` : '']
      : ['the more often you miss it or play another one instead', ` A key gets its colour once it has come up ${ENOUGH_TIMES} times.`];
  if (!all) return `The keyboard warms up with your next test: the darker a key, ${darker}.${soon}`;
  return `From ${all === 1 ? 'your first test' : `your ${latest < all ? 'last ' : ''}${tests(latest)}, in both modes`}. The darker a key, ${darker}.${soon}`;
}

function scale(keys: readonly KeySpeed[], by: Measure): HTMLElement {
  const [light, dark] = by === 'speed' ? ['As quick as the rest', 'Slows you down most'] : ['Always right', `Right ${percent(1 - darkest(keys, by))}% of the time`];
  return el('div', { class: 'scale', 'aria-hidden': 'true' }, el('span', {}, light), el('i', {}), el('span', {}, dark), el('span', { class: 'blank' }, 'Too few notes to tell'));
}

/** One of the worst notes, as it looks in a score. */
const card = (key: KeySpeed, by: Measure) => el('li', {}, printed([{ midi: key.midi, step: stepOf(key.midi) }]), el('div', {}, el('b', {}, noteName(key.midi)), el('p', {}, capital(inWords(key, by)))));

function table(keys: readonly KeySpeed[]): HTMLElement {
  const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}%`;
  return el(
    'table',
    {},
    el('thead', {}, el('tr', {}, ...['Key', 'Time compared with your other notes', 'Accuracy', 'Right', 'Asked for'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...keys.map((k) => el('tr', {}, ...[noteName(k.midi), k.right ? signed(Math.round(k.slower * 100)) : '–', `${percent(k.right / k.asked)}%`, k.right, k.asked].map((x) => el('td', {}, String(x)))))),
  );
}
