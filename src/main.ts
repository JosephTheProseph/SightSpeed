import '@fontsource-variable/besley/wght.css';
import '@fontsource-variable/libre-franklin/wght.css';
import './style.css';
import { Microphone, MicrophoneError, type Recording } from './audio/microphone.ts';
import { Playback } from './audio/playback.ts';
import { groupsOf, levelName, type ExcerptInfo } from './core/excerpt.ts';
import type { ScoreGroup } from './core/score.ts';
import { Take, type Result } from './core/take.ts';
import { levels, library, openExcerpt } from './library.ts';
import { saveTake } from './save.ts';
import { addResult, loadSettings, pastResults, saveSettings } from './store.ts';
import { byId, el } from './ui/dom.ts';
import { clock, resultPanel } from './ui/results.ts';
import { ScoreView } from './ui/score-view.ts';
import { soundCheck } from './ui/sound-check.ts';

/** Stop by itself if nothing has been played for this long. */
const GIVE_UP_SECONDS = 12;
/** Close the microphone if it hasn't been used for this long. */
const MICROPHONE_IDLE_MS = 90_000;
const STAFF_SIZES = [28, 32, 36, 40, 44, 50, 56, 64, 72];

type State = 'choosing' | 'listening' | 'playing' | 'done' | 'replaying';
/** States in which the page shrinks to a thin strip above the score. */
const RUNNING: readonly State[] = ['listening', 'playing', 'replaying'];

const settings = loadSettings();
const view = new ScoreView(byId('score'));
const playback = new Playback();
const level = byId<HTMLInputElement>('level');
const status = byId('status');
const startButton = byId<HTMLButtonElement>('start');

let state: State = 'choosing';
let info: ExcerptInfo = library[0]!;
let groups: ScoreGroup[] = [];
let mic: Microphone | null = null;
let take: Take | null = null;
/** Pitch correction this take was heard with, and what the piano measured during it. */
let usedCents = 0;
let cents: number | null = null;
let framesAt = 0;
let placedShown = -1;
let result: Result | null = null;
let recording: Recording | null = null;
let idle = 0;
let awake: WakeLockSentinel | null = null;

function enter(next: State): void {
  state = next;
  document.body.dataset.state = next;
  document.body.toggleAttribute('data-running', RUNNING.includes(next));
}

// --- Choosing a piece ------------------------------------------------------------------------------------------------

async function choose(next: ExcerptInfo): Promise<void> {
  info = next;
  settings.level = next.level;
  saveSettings(settings);
  level.value = String(levels.indexOf(next.level));
  level.setAttribute('aria-valuetext', `Level ${next.level}, ${levelName(next.level)}`);
  byId('level-name').textContent = `${next.level} of 10, ${levelName(next.level)}`;
  // A long title breaks after a comma, not in the middle of "E minor" or "Op. 9".
  byId('piece-title').replaceChildren(...next.title.split(/(?<=,) /).flatMap((part) => [el('span', {}, part), ' ']));
  byId('piece-about').textContent = [next.composer, next.part, `${next.keys}\u00a0notes`].filter(Boolean).join(', ');
  byId('another').hidden = library.filter((e) => e.level === next.level).length < 2;
  byId('credit').textContent = next.source;
  playback.stop();
  enter('choosing');
  startButton.disabled = true;
  try {
    const opened = await openExcerpt(next.id);
    if (info !== next) return;
    groups = groupsOf(opened);
    await view.show(opened.mei, groups);
    startButton.disabled = info !== next;
  } catch {
    byId('credit').textContent = 'This score could not be loaded. Check your connection and reload the page.';
  }
}

function pickAtLevel(wanted: number): ExcerptInfo {
  const options = library.filter((e) => e.level === wanted);
  const others = options.filter((e) => e !== info);
  const from = others.length ? others : options;
  return from[Math.floor(Math.random() * from.length)]!;
}

// --- Taking a test ---------------------------------------------------------------------------------------------------

async function checkMicrophone(): Promise<boolean> {
  mic ??= new Microphone();
  clearTimeout(idle);
  const learned = await soundCheck(byId<HTMLDialogElement>('sound-check'), mic, settings);
  if (learned) {
    Object.assign(settings, learned);
    saveSettings(settings);
  }
  closeMicrophoneSoon();
  return learned != null;
}

async function start(): Promise<void> {
  if (startButton.disabled || state === 'listening' || state === 'playing') return;
  playback.stop();
  // The first visit starts with a sound check. After that the piano's pitch is known.
  if (settings.cents == null && !(await checkMicrophone())) return;
  mic ??= new Microphone();
  clearTimeout(idle);
  take = null;
  result = null;
  recording = null;
  placedShown = -1;
  cents = null;
  view.setMarks([]);
  view.annotate(null);
  enter('listening');
  status.textContent = 'Getting the microphone ready';
  byId('clock').textContent = '0:00';
  scrollTo({ top: 0 });
  try {
    if (!mic.isOpen) await mic.open(settings.microphone ?? undefined);
  } catch (e) {
    fail(e);
    return;
  }
  if ((state as State) !== 'listening') return;
  mic.onFailure = (message) => fail(new MicrophoneError(message));
  mic.onPitch = (measured) => (cents = measured ?? cents);
  mic.onLevel = (peak) => (byId('play-level').style.width = `${Math.min(100, (Math.log10(Math.max(peak, 0.001)) / 3 + 1) * 100)}%`);
  usedCents = settings.cents ?? 0;
  mic.listen({ onFrames: hear }, { cents: usedCents, record: true });
  status.textContent = 'Listening. The clock starts on your first note.';
  view.setMarker(0);
  awake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
}

function hear(frames: Float32Array, secondsPerFrame: number): void {
  take ??= new Take(groups, secondsPerFrame);
  take.push(frames);
  framesAt = performance.now();

  if (state === 'listening' && take.startedAt != null) {
    enter('playing');
    status.textContent = '';
    requestAnimationFrame(tick);
  }
  if (take.heard.length !== placedShown) {
    placedShown = take.heard.length;
    view.setMarks(take.liveMarks());
    view.setMarker(take.next);
  }
  if (take.done || (state === 'playing' && take.silence > GIVE_UP_SECONDS)) void finish();
}

function showTime(seconds: number): void {
  byId('clock').textContent = clock(Math.max(0, seconds));
}

function tick(): void {
  if (state !== 'playing' || !take) return;
  const now = take.now + (performance.now() - framesAt) / 1000;
  showTime(now - take.startedAt!);
  requestAnimationFrame(tick);
}

async function finish(): Promise<void> {
  if (state !== 'playing' && state !== 'listening') return;
  void awake?.release();
  awake = null;
  const finished = take;
  if (!finished || finished.startedAt == null) {
    void mic?.finish();
    view.setMarker(null);
    enter('choosing');
    closeMicrophoneSoon();
    return;
  }
  result = finished.finish();
  // A piano drifts with the weather, so keep up with it from one take to the next.
  if (cents != null) settings.cents = cents;
  saveSettings(settings);
  if (result.complete) {
    addResult({ excerpt: info.id, level: info.level, at: new Date().toISOString(), npm: result.npm, accuracy: result.accuracy, seconds: result.seconds, complete: true });
  }
  showResult(result);
  recording = await mic!.finish();
  closeMicrophoneSoon();
}

function fail(e: unknown): void {
  enter('choosing');
  view.setMarker(null);
  byId('piece-about').textContent = e instanceof MicrophoneError ? e.message : 'Something went wrong with the microphone. Reload the page and try again.';
}

function closeMicrophoneSoon(): void {
  clearTimeout(idle);
  idle = window.setTimeout(() => mic?.closeStream(), MICROPHONE_IDLE_MS);
}

// --- Afterwards ------------------------------------------------------------------------------------------------------

function showResult(r: Result): void {
  view.setMarker(null);
  view.setMarks(r.marks);
  view.annotate(r);
  const past = pastResults().filter((p) => p.level === info.level && p.complete);
  const nodes = resultPanel(info.title, r, r.complete ? past : [], {
    again: () => void start(),
    choose: () => void choose(info),
    listen: () => listenFrom(0),
    save: saveRecording,
  });
  byId('result').replaceChildren(...nodes);
  enter('done');
  scrollTo({ top: 0 });
}

/** Play the recording from the moment a group was played, moving the marker along with it. */
function listenFrom(group: number): void {
  if (!recording || !result || (state !== 'done' && state !== 'replaying')) return;
  playback.stop();
  const { times } = result;
  const first = times.find((t) => t != null) ?? 0;
  const from = times.slice(0, group + 1).findLast((t) => t != null) ?? first;
  playback.onTime = (now) => {
    const at = times.findLastIndex((t) => t != null && t <= now);
    view.setMarker(at < 0 ? null : at);
    showTime(now - first);
  };
  playback.onStop = () => {
    view.setMarker(null);
    if (state === 'replaying') enter('done');
  };
  status.textContent = 'Playing your recording. Click the score to jump.';
  enter('replaying');
  playback.play(recording, Math.max(0, from - 0.4));
}

view.onPick = listenFrom;

function saveRecording(): void {
  if (!recording || !result || !take) return;
  const stamp = new Date().toLocaleString('sv').replace(/[: ]/g, '-').slice(0, 16);
  void saveTake(`sightspeed-${info.id}-${stamp}`, recording, { excerpt: info.id, microphone: mic?.label, cents: usedCents, ...result, heard: take.heard });
}

// --- Controls --------------------------------------------------------------------------------------------------------

level.max = String(levels.length - 1);
level.min = '0';
level.addEventListener('input', () => void choose(pickAtLevel(levels[Number(level.value)]!)));
startButton.addEventListener('click', () => void start());
byId('stop').addEventListener('click', stop);
byId('another').addEventListener('click', () => void choose(pickAtLevel(info.level)));
byId('check-microphone').addEventListener('click', () => void checkMicrophone());
byId('smaller').addEventListener('click', () => resize(-1));
byId('larger').addEventListener('click', () => resize(1));

function stop(): void {
  if (state === 'replaying') playback.stop();
  else void finish();
}

function resize(step: number): void {
  const i = STAFF_SIZES.indexOf(settings.staff);
  settings.staff = STAFF_SIZES[Math.min(STAFF_SIZES.length - 1, Math.max(0, (i < 0 ? 4 : i) + step))]!;
  saveSettings(settings);
  void view.resize(settings.staff);
}

// The space bar can be reached from a piano stool without looking for a button.
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') stop();
  if (e.key === ' ' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    if (RUNNING.includes(state)) stop();
    else void start();
  }
});

void view.resize(settings.staff);
void choose(library.find((e) => e.level === settings.level) ?? library[0]!);
