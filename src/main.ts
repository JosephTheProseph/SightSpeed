import '@fontsource-variable/besley/wght.css';
import '@fontsource-variable/libre-franklin/wght.css';
import './style.css';
import { Microphone, MicrophoneError } from './audio/microphone.ts';
import type { Frames } from './audio/pipeline.ts';
import { Playback } from './audio/playback.ts';
import type { Recording } from './audio/protocol.ts';
import { groupsOf, levelName, type ExcerptInfo } from './core/excerpt.ts';
import { nextUp } from './core/order.ts';
import type { ScoreGroup } from './core/score.ts';
import { Take, type Result } from './core/take.ts';
import { levels, library, openExcerpt } from './library.ts';
import { saveTake } from './save.ts';
import { addResult, loadSettings, markSeen, pastResults, saveSettings, seenExcerpts } from './store.ts';
import { byId, el } from './ui/dom.ts';
import { clock, resultPanel } from './ui/results.ts';
import { ScoreView } from './ui/score-view.ts';
import { soundCheck } from './ui/sound-check.ts';
import { stylePanel } from './ui/style-panel.ts';

/** A test ends by itself if nothing has been played for this long. */
const GIVE_UP_SECONDS = 12;
/** Listening stops by itself if nobody has begun to play for this long. */
const IDLE_SECONDS = 300;
/** How long a result stays up before the next piece, unless the player stops the countdown. */
const RESULT_SECONDS = 10;
/** Sound kept from before the first note. */
const LEAD_IN_SECONDS = 5;
const STAFF_SIZES = [28, 32, 36, 40, 44, 50, 56, 64, 72];

const INVITATION = 'Press Start, then just play. The clock starts on your first note.';
const LISTENING = 'Listening. The clock starts on your first note.';

/** off: not listening. ready: waiting for the first note. done: showing a result. */
type State = 'off' | 'ready' | 'playing' | 'done' | 'replaying';

const settings = loadSettings();
const view = new ScoreView(byId('score'));
const playback = new Playback();
const level = byId<HTMLInputElement>('level');
const nextButton = byId<HTMLButtonElement>('next');

let state: State = 'off';
let info: ExcerptInfo = library.find((e) => e.id === settings.excerpt) ?? nextUp(library, settings.level, null, seenExcerpts());
let upNext: ExcerptInfo = info;
let groups: ScoreGroup[] = [];
let mic: Microphone | null = null;
let take: Take | null = null;
/** Pitch correction this take was heard with, and what the piano measured during it. */
let usedCents = 0;
let cents: number | null = null;
let framesAt = 0;
let forgotten = 0;
let result: Result | null = null;
let recording: Recording | null = null;
let countdown = 0;
let awake: WakeLockSentinel | null = null;
/** Set while the page is hidden, if it was listening until then. */
let resume = false;

function enter(next: State): void {
  state = next;
  document.body.dataset.state = next;
  for (const b of document.querySelectorAll<HTMLElement>('[data-for]')) b.hidden = !b.dataset.for!.split(' ').includes(next);
  if (next !== 'done') return;
  byId('another').hidden = result?.complete !== false;
  byId('stay').hidden = !countdown;
}

function say(text: string): void {
  byId('status').textContent = text;
}

function showTime(seconds: number): void {
  byId('clock').textContent = clock(Math.max(0, seconds));
}

// --- The piece -------------------------------------------------------------------------------------------------------

/** Put a piece on the stand, and go on listening if the microphone is open. */
async function show(next: ExcerptInfo): Promise<void> {
  info = next;
  settings.level = next.level;
  settings.excerpt = next.id;
  saveSettings(settings);
  markSeen(next.id);
  level.value = String(levels.indexOf(next.level));
  level.setAttribute('aria-valuetext', `Level ${next.level}, ${levelName(next.level)}`);
  byId('level-name').textContent = `${next.level} of 10, ${levelName(next.level)}`;
  // A long title breaks after a comma, not in the middle of "E minor" or "Op. 9".
  byId('piece-title').replaceChildren(...next.title.split(/(?<=,) /).flatMap((part) => [el('span', {}, part), ' ']));
  byId('piece-about').textContent = [next.composer, next.part, `${next.keys}\u00a0notes`].filter(Boolean).join(', ');
  byId('credit').textContent = next.source;
  stopCounting();
  playback.stop();
  void mic?.finish();
  take = null;
  result = null;
  recording = null;
  enter('off');
  showTime(0);
  say(mic?.isOpen ? '' : INVITATION);
  scrollTo({ top: 0 });
  try {
    const opened = await openExcerpt(next.id);
    if (info !== next) return;
    groups = groupsOf(opened);
    await view.show(opened.mei, groups);
  } catch {
    say('This score could not be loaded. Check your connection and reload the page.');
    return;
  }
  if (info === next && (state as State) === 'off' && mic?.isOpen) listen();
}

const another = () => void show(nextUp(library, settings.level, info, seenExcerpts()));

// --- Listening -------------------------------------------------------------------------------------------------------

async function checkMicrophone(): Promise<boolean> {
  const wasListening = state === 'ready' || state === 'playing';
  mic ??= new Microphone();
  stopCounting();
  // Allowing the microphone for the first time can reload the page. Remember to come back here if it does.
  sessionStorage.setItem('checking', '1');
  const learned = await soundCheck(byId<HTMLDialogElement>('sound-check'), mic, settings);
  sessionStorage.removeItem('checking');
  if (learned) {
    Object.assign(settings, learned);
    saveSettings(settings);
  }
  if (wasListening && mic.isOpen) listen();
  else if (!learned) mic.closeStream();
  return learned != null;
}

/** Open the microphone and wait for the first note of the piece on show. `asked` is false when the page does it by itself. */
async function start(asked = true): Promise<void> {
  if (state === 'ready' || state === 'playing') return;
  playback.stop();
  stopCounting();
  // The first visit starts with a sound check. After that the piano's pitch is known.
  if (settings.cents == null && !(await checkMicrophone())) return;
  mic ??= new Microphone();
  try {
    if (!mic.isOpen) {
      say('Getting the microphone ready');
      await mic.open(settings.microphone ?? undefined);
    }
  } catch (e) {
    return asked ? fail(e) : pause(INVITATION);
  }
  settings.listen = true;
  saveSettings(settings);
  if (groups.length) listen();
}

function listen(): void {
  stopCounting();
  playback.stop();
  take = null;
  result = null;
  recording = null;
  cents = null;
  forgotten = 0;
  usedCents = settings.cents ?? 0;
  mic!.onFailure = (message) => fail(new MicrophoneError(message));
  mic!.onPitch = (measured) => (cents = measured ?? cents);
  mic!.onLevel = (peak) => (byId('play-level').style.width = `${Math.min(100, (Math.log10(Math.max(peak, 0.001)) / 3 + 1) * 100)}%`);
  mic!.listen({ onFrames: hear }, { cents: usedCents, record: true });
  view.clear();
  view.setMarker(0);
  showTime(0);
  enter('ready');
  say(LISTENING);
  void keepAwake();
}

/** Stop listening until asked to start again. */
function pause(why: string): void {
  void mic?.finish();
  mic?.closeStream();
  void awake?.release();
  awake = null;
  take = null;
  view.clear();
  view.setMarker(null);
  byId('play-level').style.width = '0';
  showTime(0);
  enter('off');
  say(why);
}

function fail(e: unknown): void {
  pause(e instanceof MicrophoneError ? e.message : 'Something went wrong with the microphone. Reload the page and try again.');
}

/** Nobody touches the computer while they play, so ask for the screen to stay on. */
async function keepAwake(): Promise<void> {
  if (awake && !awake.released) return;
  awake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
}

// --- Playing ---------------------------------------------------------------------------------------------------------

function hear({ onsets, rises }: Frames, secondsPerFrame: number): void {
  take ??= new Take(groups, secondsPerFrame);
  take.push(onsets, rises);
  framesAt = performance.now();
  const started = take.startedAt != null;
  if (state === 'ready' && started) {
    enter('playing');
    say('');
    requestAnimationFrame(tick);
  } else if (state === 'playing' && !started) {
    // It was something else that sounded like the first note.
    enter('ready');
    say(LISTENING);
    showTime(0);
  }
  view.follow(take.live());
  view.setMarker(started ? take.next : 0);
  if (started) {
    if (take.done || take.silence > GIVE_UP_SECONDS) void finish();
  } else if (take.now > IDLE_SECONDS) {
    pause('Listening is paused. Press Start when you are ready to play.');
  } else if (take.now > forgotten + 2 * LEAD_IN_SECONDS) {
    forgotten = take.now - LEAD_IN_SECONDS;
    mic?.forget(forgotten);
  }
}

function tick(): void {
  if (state !== 'playing' || take?.startedAt == null) return;
  showTime(take.now + (performance.now() - framesAt) / 1000 - take.startedAt);
  requestAnimationFrame(tick);
}

async function finish(): Promise<void> {
  if (state !== 'playing' || !take) return;
  const finished = take;
  const r = (result = finished.finish());
  // A piano drifts with the weather, so keep up with it from one take to the next.
  if (cents != null) settings.cents = cents;
  saveSettings(settings);
  if (r.complete) addResult({ excerpt: info.id, level: info.level, at: new Date().toISOString(), npm: r.npm, accuracy: r.accuracy, seconds: r.seconds, complete: true });
  showResult(r);
  const recorded = await mic!.finish();
  if (result === r) recording = recorded;
}

// --- Afterwards ------------------------------------------------------------------------------------------------------

function showResult(r: Result): void {
  view.setMarker(null);
  view.settle(r);
  const past = pastResults().filter((p) => p.level === info.level && p.complete);
  byId('result').replaceChildren(...resultPanel(info.title, r, r.complete ? past : [], { again: () => void start(), listen: () => listenFrom(0), save: saveRecording }));
  enter('done');
  showTime(r.seconds);
  scrollTo({ top: 0 });
  // A test that was broken off comes round again. One that was finished makes way for another piece.
  upNext = r.complete ? nextUp(library, settings.level, info, seenExcerpts()) : info;
  if (r.complete) void openExcerpt(upNext.id).catch(() => {});
  countDown(r.complete ? 'Next piece' : 'Try again');
}

const sayWhatIsNext = () => say(result?.complete ? `Next: ${upNext.title}` : 'You stopped before the end.');

function countDown(action: string): void {
  let left = RESULT_SECONDS;
  const label = () => nextButton.replaceChildren(action, el('span', { class: 'left' }, String(left)));
  sayWhatIsNext();
  label();
  nextButton.style.setProperty('--seconds', `${RESULT_SECONDS}s`);
  nextButton.classList.add('counting');
  byId('stay').hidden = false;
  countdown = window.setInterval(() => {
    left--;
    if (left > 0) label();
    else onward();
  }, 1000);
}

/** The player is still looking at the result, so leave it up. */
function stopCounting(): void {
  if (!countdown) return;
  clearInterval(countdown);
  countdown = 0;
  nextButton.classList.remove('counting');
  nextButton.querySelector('.left')?.remove();
  byId('stay').hidden = true;
}

function onward(): void {
  stopCounting();
  if (upNext === info) void start();
  else void show(upNext);
}

/** Play the recording from the moment a group was played, moving the marker along with it. */
function listenFrom(group: number): void {
  if (!recording || !result || (state !== 'done' && state !== 'replaying')) return;
  stopCounting();
  playback.stop();
  const { times } = result;
  const seconds = result.seconds;
  const first = times.find((t) => t != null) ?? 0;
  const from = times.slice(0, group + 1).findLast((t) => t != null) ?? first;
  playback.onTime = (now) => {
    const at = times.findLastIndex((t) => t != null && t <= now);
    view.setMarker(at < 0 ? null : at);
    showTime(now - first);
  };
  playback.onStop = () => {
    view.setMarker(null);
    showTime(seconds);
    if (state !== 'replaying') return;
    enter('done');
    sayWhatIsNext();
  };
  enter('replaying');
  say('Playing your recording. Click the score to jump.');
  playback.play(recording, Math.max(0, from - 0.4));
}

view.onPick = listenFrom;

function saveRecording(): void {
  if (!recording || !result || !take) return;
  stopCounting();
  const stamp = new Date().toLocaleString('sv').replace(/[: ]/g, '-').slice(0, 16);
  void saveTake(`sightspeed-${info.id}-${stamp}`, recording, { excerpt: info.id, microphone: mic?.label, cents: usedCents, ...result, heard: take.heard });
}

// --- Controls --------------------------------------------------------------------------------------------------------

level.max = String(levels.length - 1);
level.min = '0';
level.addEventListener('input', () => void show(nextUp(library, levels[Number(level.value)]!, info, seenExcerpts())));
byId('start').addEventListener('click', () => void start());
byId('stop').addEventListener('click', stop);
byId('another').addEventListener('click', another);
byId('pause').addEventListener('click', () => {
  settings.listen = false;
  saveSettings(settings);
  pause('Listening is paused.');
});
byId('stay').addEventListener('click', stopCounting);
nextButton.addEventListener('click', onward);
byId('check-microphone').addEventListener('click', () => void checkMicrophone());
byId('smaller').addEventListener('click', () => resize(-1));
byId('larger').addEventListener('click', () => resize(1));
stylePanel(byId('styles'), byId('styles-button'), () => settings.style, (style) => {
  settings.style = style;
  dress();
});

function stop(): void {
  if (state === 'replaying') playback.stop();
  else void finish();
}

function resize(step: number): void {
  const i = STAFF_SIZES.indexOf(settings.staff);
  settings.staff = STAFF_SIZES[Math.min(STAFF_SIZES.length - 1, Math.max(0, (i < 0 ? 4 : i) + step))]!;
  dress();
}

function dress(): void {
  saveSettings(settings);
  view.dress(settings.staff, settings.style).catch(() => say('This score style could not be loaded. Check your connection and try again.'));
}

// Anyone who scrolls or clicks around in a result is still busy with it.
for (const type of ['wheel', 'touchmove']) addEventListener(type, () => stopCounting(), { passive: true });
for (const id of ['score', 'result', 'styles-button', 'smaller', 'larger']) byId(id).addEventListener('pointerdown', () => stopCounting());

// The space bar can be reached from a piano stool without looking for a button. It always does the next thing.
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (countdown) stopCounting();
    else stop();
  }
  if (e.key !== ' ' || e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  if (state === 'off') void start();
  else if (state === 'ready') another();
  else if (state === 'done') onward();
  else stop();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'ready') {
    pause(INVITATION);
    resume = true;
  } else if (!document.hidden && resume) {
    resume = false;
    void start();
  } else if (!document.hidden && awake) {
    void keepAwake();
  }
});

async function open(): Promise<void> {
  void view.dress(settings.staff, settings.style);
  await show(info);
  if (!(await Microphone.isAllowed())) return;
  // The page may only just have been given the microphone, in the middle of the sound check.
  if (sessionStorage.getItem('checking') || (settings.listen && settings.cents != null)) await start(false);
}

void open();
