import '@fontsource-variable/besley/wght.css';
import '@fontsource-variable/libre-franklin/wght.css';
import './style.css';
import './stats.css';
import { Account } from './account/account.ts';
import { accountPanel } from './account/panel.ts';
import { Metronome, tickFor } from './audio/metronome.ts';
import { Microphone, MicrophoneError } from './audio/microphone.ts';
import type { Frames } from './audio/pipeline.ts';
import { Playback } from './audio/playback.ts';
import type { Recording } from './audio/protocol.ts';
import { Coach } from './core/coach.ts';
import { Downbeats } from './core/downbeats.ts';
import { levelName } from './core/excerpt.ts';
import { tempoAt } from './core/expression.ts';
import { addUp, countIntervals, idOf, intervalName, KINDS, weakest } from './core/intervals.ts';
import { loudnessOf, NoiseWatch } from './core/noise.ts';
import { judge, type Mode, type Scores } from './core/scores.ts';
import { stepsOf } from './core/slow-keys.ts';
import { Take, type Result } from './core/take.ts';
import { levels, library } from './library.ts';
import { saveTake } from './save.ts';
import { nextSheet, openSheet, type Sheet } from './stand.ts';
import { addIntervals, addResult, addSteps, loadSettings, markSeen, pastIntervals, pastResults, saveSettings } from './store.ts';
import { curtainUp, liftCurtain } from './ui/curtain.ts';
import { byId, el } from './ui/dom.ts';
import { explain } from './ui/explain.ts';
import { spinOnClick } from './ui/logo.ts';
import { clock, lookBack } from './ui/look-back.ts';
import { sendHome, takeIn } from './ui/moving.ts';
import { swing } from './ui/pendulum.ts';
import { reminder } from './ui/reminder.ts';
import { ScoreView } from './ui/score-view.ts';
import { flash, showScores } from './ui/scoreboard.ts';
import { soundCheck } from './ui/sound-check.ts';
import { StatsPage } from './ui/stats-page.ts';
import { stylePanel } from './ui/style-panel.ts';
import { watchForUpdates } from './ui/updates.ts';

/** An attempt ends by itself if nothing has been played for this long. */
const GIVE_UP_SECONDS = 12;
/** Listening stops by itself if nobody has begun to play for this long. */
const IDLE_SECONDS = 300;
/** Sound kept from before the first note. */
const LEAD_IN_SECONDS = 5;
const STAFF_SIZES = [28, 32, 36, 40, 44, 50, 56, 64, 72];

const INVITATION = 'Press Start, then play. The clock starts when you do.';
const LISTENING = 'Listening. The clock starts when you do.';
const BROKEN_OFF = 'Not finished, so it doesn’t count. Try again.';
const NEW_PHRASES = 'Not finished, so it doesn’t count. Here are some new phrases.';

/**
 * off: not listening. turning: another score is on its way. ready: waiting for the first note. review: looking back at the
 * last attempt. replaying: hearing it.
 */
type State = 'off' | 'turning' | 'ready' | 'playing' | 'review' | 'replaying';

/** What the tabs at the top lead to. The address of the page says which one is open. */
type Page = 'test' | 'stats';

/** An attempt with everything needed to look back at it. */
interface Attempt {
  sheet: Sheet;
  take: Take;
  result: Result;
  scores: Scores;
  pace: number | null;
  /** The pitch correction it was heard with. */
  cents: number;
  /** Whether there was a metronome, whose pitch would then have been left out. */
  metronome: boolean;
  recording: Promise<Recording>;
}

// Whatever a player brings along has to be in place before anything is read.
await takeIn();

const settings = loadSettings();
const view = new ScoreView(byId('score'));
const playback = new Playback();
const metronome = new Metronome();
const stats = new StatsPage(settings);
const account = new Account();
const level = byId<HTMLInputElement>('level');
const closePopUp = explain(byId('info'), byId('aims'));
spinOnClick(byId('home'));
sendHome(byId('moved'), settings);
watchForUpdates(byId('updated'));

let page: Page = 'test';
let state: State = 'off';
/** What is on the stand, and what comes after it. */
let sheet: Sheet | null = null;
let upNext: Promise<Sheet> | null = null;
let turns = 0;
let last: Attempt | null = null;
let mic: Microphone | null = null;
let take: Take | null = null;
/** Speaks up during a Read test. */
let coach: Coach | null = null;
/** Knows where the first beats are while the metronome ticks. */
let downbeats: Downbeats | null = null;
/** Keeps an ear on the room, from one take to the next. */
const noise = new NoiseWatch();
/** What the piano's pitch was measured to be during this take. */
let cents: number | null = null;
let framesAt = 0;
let forgotten = 0;
let awake: WakeLockSentinel | null = null;
/** Set by switching the metronome on, so that it can be heard even before the page is listening. A pause ends that. */
let ticking = false;
/** Set while nobody can see the score, if it was listening until then. */
let resume = false;

function enter(next: State): void {
  state = next;
  document.body.dataset.state = next;
  for (const b of document.querySelectorAll<HTMLElement>('[data-for]')) b.hidden = !b.dataset.for!.split(' ').includes(next);
  if (!last) byId('look-back').hidden = true;
  if (next === 'playing') closePopUp();
  if (next === 'off' || next === 'review') noise.rest();
  warn();
  keepTime();
}

function say(text: string): void {
  byId('status').textContent = text;
}

/** Tells the player when there is too much noise in the room. */
function warn(): void {
  byId('noise').hidden = !noise.warning;
}

function showTime(seconds: number): void {
  byId('clock').textContent = clock(Math.max(0, seconds));
  // The long hand of the watch in the logo goes round once a minute.
  byId('home').style.setProperty('--turn', `${Math.max(0, seconds) * 6}deg`);
}

/**
 * In Read mode the metronome ticks while the page is listening, at the tempo that is marked where the player is. `times`
 * says when each group was struck, in seconds of this take, and moves the accent to the first beats.
 */
function keepTime(times?: readonly (number | null)[]): void {
  const on = settings.metronome && page === 'test' && !document.hidden && (state === 'ready' || state === 'playing' || (state === 'off' && ticking));
  if (!on || !sheet?.excerpt) {
    metronome.stop();
    downbeats = null;
    return mic?.leaveOut(null);
  }
  const { bpm } = tempoAt(sheet.excerpt.tempo, sheet.groups[take?.marker ?? 0]!.onset);
  const tick = tickFor(sheet.groups);
  const accents = (downbeats ??= new Downbeats(sheet.groups, sheet.excerpt));
  if (times) accents.follow(times.map((t) => (t == null ? null : metronome.ticksAt(mic!.since + 1000 * t))));
  metronome.keep(60 / bpm, tick, (n) => accents.placeOf(n), mic?.output ?? null);
  mic?.leaveOut(tick.range);
}

/** The metronome has been switched on or off. */
function wind(): void {
  ticking = settings.metronome;
  keepTime();
}

// --- What to play ----------------------------------------------------------------------------------------------------

/** Put something else on the stand, and go on listening if the microphone is open. `message` is what to say then. */
async function turnTo(coming: Promise<Sheet>, message = LISTENING): Promise<void> {
  const turn = ++turns;
  upNext = null;
  playback.stop();
  void mic?.finish();
  take = null;
  enter('turning');
  showTime(0);
  view.setMarker(null);
  say('');
  if (!mic?.isOpen) scrollTo({ top: 0 });
  try {
    const next = await coming;
    if (turn !== turns) return;
    sheet = next;
    describe(next);
    await view.show(next.mei, next.groups);
  } catch {
    if (turn === turns) say('This score could not be loaded. Check your connection and reload the page.');
    return;
  }
  if (turn !== turns) return;
  remind();
  if (mic?.isOpen) listen(message);
  else {
    enter('off');
    say(INVITATION);
  }
  // Have the next one drawn before it is wanted, but not while the curtain is going up. Drawing holds up everything else.
  upNext = nextSheet(settings.mode, settings.level, sheet);
  Promise.all([upNext, curtainUp]).then(([s]) => (turn === turns ? view.prepare(s.mei) : undefined)).catch(() => {});
}

function describe({ mode, level, title, about, credit, excerpt }: Sheet): void {
  if (excerpt) {
    settings.excerpt = excerpt.id;
    markSeen(excerpt.id);
  }
  Object.assign(settings, { mode, level });
  saveSettings(settings);
  showChoice();
  // A long title breaks after a comma, not in the middle of "E minor" or "Op. 9".
  byId('piece-title').replaceChildren(...title.split(/(?<=,) /).flatMap((part) => [el('span', {}, part), ' ']));
  byId('piece-about').textContent = about;
  byId('credit').textContent = credit;
}

const another = (message?: string) => void turnTo(upNext ?? nextSheet(settings.mode, settings.level, sheet), message);

/** Something new, in the mode and at the level that were just chosen. */
function choose(mode: Mode, difficulty: number): void {
  settings.mode = mode;
  settings.level = difficulty;
  showChoice();
  void turnTo(nextSheet(mode, difficulty, sheet));
}

function showChoice(): void {
  byId<HTMLInputElement>(`mode-${settings.mode}`).checked = true;
  level.value = String(levels.indexOf(settings.level));
  level.setAttribute('aria-valuetext', `Level ${settings.level}, ${levelName(settings.level)}`);
  byId('level-name').textContent = `${settings.level} of 10, ${levelName(settings.level)}`;
  byId('another').textContent = settings.mode === 'speed' ? 'New phrases' : 'Another piece';
  // Phrases have no tempo to keep.
  byId('beat').hidden = settings.mode === 'speed';
  showBoard(settings.mode, settings.level);
}

/** Highlight the weakest interval of either kind in the score, and say which ones those are. */
function remind(): void {
  const log = addUp(pastIntervals());
  const weak = KINDS.flatMap((kind) => weakest(kind, log, 1)).map((w) => ({ ...w, found: sheet?.intervals.filter((i) => idOf(i) === idOf(w)) ?? [] }));
  view.highlight(settings.highlight ? weak.flatMap((w) => w.found) : []);
  byId('focus').replaceChildren(...reminder(settings.highlight, weak.map((w) => ({ kind: w.kind, name: intervalName(w.kind, w), here: w.found.length > 0 }))));
}

/** The latest scores in a mode at a level. They stay lit up as long as they are those of the last attempt. */
function showBoard(mode: Mode, level: number): void {
  const lit = last?.result.complete === true && last.sheet.mode === mode && last.sheet.level === level;
  showScores(byId('board'), mode, pastResults(mode, level), lit);
}

// --- Listening -------------------------------------------------------------------------------------------------------

async function checkMicrophone(): Promise<boolean> {
  const wasListening = state === 'ready' || state === 'playing';
  if (wasListening) pause(INVITATION);
  ticking = false;
  keepTime();
  mic ??= new Microphone();
  // Allowing the microphone for the first time can reload the page. Remember to come back here if it does.
  sessionStorage.setItem('checking', '1');
  const learned = await soundCheck(byId<HTMLDialogElement>('sound-check'), mic, settings);
  sessionStorage.removeItem('checking');
  if (learned) {
    // Another microphone, or the same one in another place, hears the piano louder or softer.
    Object.assign(settings, learned, { loudness: null });
    saveSettings(settings);
  }
  if (wasListening && mic.isOpen) listen();
  else if (!learned) mic.closeStream();
  return learned != null;
}

/** Open the microphone and wait for the first note. `asked` is false when the page does it by itself. */
async function start(asked = true): Promise<void> {
  if (state !== 'off') return;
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
  if (sheet) listen();
}

/** Wait for the first note of what is on the stand, on a clean page. */
function listen(message = LISTENING): void {
  playback.stop();
  take = null;
  cents = null;
  forgotten = 0;
  mic!.onFailure = (problem) => fail(new MicrophoneError(problem));
  mic!.onPitch = (measured) => (cents = measured ?? cents);
  mic!.onLevel = (peak) => byId('play-level').style.setProperty('width', `${Math.min(100, (Math.log10(Math.max(peak, 0.001)) / 3 + 1) * 100)}%`);
  mic!.listen({ onFrames: hear }, { cents: settings.cents ?? 0, record: true });
  view.clear();
  view.setMarker(0);
  showTime(0);
  enter('ready');
  say(message);
  void keepAwake();
}

/** Stop listening until asked to start again. */
function pause(why: string): void {
  void mic?.finish();
  mic?.closeStream();
  void awake?.release();
  awake = null;
  take = null;
  ticking = false;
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

function hear({ onsets, rises, levels, floors }: Frames, secondsPerFrame: number): void {
  if (!sheet) return;
  const { groups } = sheet;
  if (!take) {
    take = new Take(groups, secondsPerFrame, sheet.back);
    coach = sheet.excerpt && new Coach(groups, sheet.excerpt, settings.loudness);
  }
  take.push(onsets, rises, levels);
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
  const live = take.live();
  view.follow(live);
  view.setMarker(take.marker);
  keepTime(live.times);
  noise.hear(floors, secondsPerFrame, () => ({
    keys: groups.flatMap((g) => g.keys.map((k) => k.midi)),
    loudness: loudnessOf(live.levels) ?? settings.noteLevel,
    strays: take!.strays(live),
  }));
  warn();
  const advice = state === 'playing' && coach?.advise(take.now, live.times, live.levels, take.marker);
  // One thing at a time.
  if (advice && !noise.warning) byId('status').replaceChildren(el('span', { class: 'advice' }, advice));
  if (started) {
    if (take.done || take.silence > GIVE_UP_SECONDS) finish();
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

/** The attempt is over. Light up the scoreboard and go straight on, or put the same thing up again if it was broken off. */
function finish(): void {
  if (state !== 'playing' || !take || !sheet) return;
  const { mode, level, groups, intervals, excerpt } = sheet;
  const result = take.finish();
  const { scores, pace, usual } = judge(groups, result, excerpt, settings.loudness);
  last = { sheet, take, result, scores, pace, cents: settings.cents ?? 0, metronome: settings.metronome, recording: mic!.finish() };
  // A piano drifts with the weather, so keep up with it from one take to the next.
  if (cents != null) settings.cents = cents;
  settings.noteLevel = loudnessOf(result.levels) ?? settings.noteLevel;
  if (!result.complete) {
    // In Speed mode the marker never goes back, not even to try again. There are always more phrases.
    if (mode === 'speed') another(NEW_PHRASES);
    else listen(BROKEN_OFF);
    return;
  }
  settings.loudness = usual;
  const at = new Date().toISOString();
  account.expect(at);
  addResult({ mode, level, excerpt: excerpt?.id ?? null, at, seconds: result.seconds, ...scores });
  addSteps(at, stepsOf(groups, result, excerpt?.tempo));
  addIntervals(at, countIntervals(intervals, result));
  void account.update();
  showBoard(mode, level);
  flash(byId('board'));
  another();
}

// --- Looking back ----------------------------------------------------------------------------------------------------

/** Show the last attempt again, with every note in its colour. */
async function review(): Promise<void> {
  if (!last) return;
  const turn = ++turns;
  const { sheet: played, result, scores, pace } = last;
  void mic?.finish();
  take = null;
  byId('review').replaceChildren(...lookBack({ title: played.title, mode: played.mode, result, scores, pace, tempo: played.excerpt?.tempo ?? [] }, pastResults(played.mode, played.level), () => void saveRecording()));
  enter('review');
  showBoard(played.mode, played.level);
  say('Click a note to hear it from there.');
  showTime(result.seconds);
  scrollTo({ top: 0 });
  byId('credit').textContent = played.credit;
  await view.show(played.mei, played.groups);
  if (turn === turns) view.settle(result);
}

/** Back to what is on the stand, or on to playing the last attempt's music again. */
function onward(again = false): void {
  const on = again ? last?.sheet : sheet;
  if (on) void turnTo(Promise.resolve(on));
}

/** Play the recording from the moment a group was played, moving the marker along with it. */
async function listenFrom(group: number): Promise<void> {
  if (!last || (state !== 'review' && state !== 'replaying')) return;
  const { times, seconds } = last.result;
  const recording = await last.recording;
  if (state !== 'review' && state !== 'replaying') return;
  playback.stop();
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
    if (state === 'replaying') enter('review');
  };
  enter('replaying');
  playback.play(recording, Math.max(0, from - 0.4));
}

view.onPick = (group) => void listenFrom(group);

async function saveRecording(): Promise<void> {
  if (!last) return;
  const { sheet: played, take, result, scores, cents, metronome, recording } = last;
  const stamp = new Date().toLocaleString('sv').replace(/[: ]/g, '-').slice(0, 16);
  const music = played.excerpt ? { excerpt: played.excerpt.id } : { mei: played.mei, groups: played.groups };
  await saveTake(`sightspeed-${played.excerpt?.id ?? 'phrases'}-${stamp}`, await recording, { mode: played.mode, level: played.level, ...music, microphone: mic?.label, cents, metronome, scores, ...result, heard: take.heard });
}

// --- Controls --------------------------------------------------------------------------------------------------------

level.max = String(levels.length - 1);
level.min = '0';
level.addEventListener('input', () => choose(settings.mode, levels[Number(level.value)]!));
for (const mode of ['speed', 'read'] as const) byId(`mode-${mode}`).addEventListener('change', () => choose(mode, settings.level));
byId('start').addEventListener('click', () => void start());
byId('restart').addEventListener('click', () => listen());
byId('another').addEventListener('click', () => another());
byId('pause').addEventListener('click', () => {
  settings.listen = false;
  saveSettings(settings);
  pause('Listening is paused.');
});
byId('look-back').addEventListener('click', () => void review());
byId('again').addEventListener('click', () => onward(true));
byId('onward').addEventListener('click', () => onward());
byId('hear').addEventListener('click', () => void listenFrom(0));
byId('hush').addEventListener('click', () => playback.stop());
byId('check-microphone').addEventListener('click', () => void checkMicrophone());
byId('noise-close').addEventListener('click', () => {
  noise.close();
  warn();
});
for (const [name, change] of [['highlight', remind], ['metronome', wind]] as const) {
  const lever = byId<HTMLInputElement>(name);
  lever.checked = settings[name];
  lever.addEventListener('change', () => {
    settings[name] = lever.checked;
    saveSettings(settings);
    change();
    // After a click, the space bar goes back to what it does for the player.
    if (!lever.matches(':focus-visible')) lever.blur();
  });
}
metronome.onChange = (beat, first) => swing(byId('rod'), beat, first);
byId('smaller').addEventListener('click', () => resize(-1));
byId('larger').addEventListener('click', () => resize(1));
stylePanel(byId('styles'), byId('styles-button'), () => settings.style, (style) => {
  settings.style = style;
  dress();
});

function resize(step: number): void {
  const i = STAFF_SIZES.indexOf(settings.staff);
  settings.staff = STAFF_SIZES[Math.min(STAFF_SIZES.length - 1, Math.max(0, (i < 0 ? 4 : i) + step))]!;
  dress();
}

function dress(): void {
  saveSettings(settings);
  view.dress(settings.staff, settings.style).catch(() => say('This score style could not be loaded. Check your connection and try again.'));
}

// The space bar can be reached from a piano stool without looking for a button. It always does the next thing.
document.addEventListener('keydown', (e) => {
  if (page !== 'test' || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (state === 'playing') listen();
    else if (state === 'replaying') playback.stop();
    else if (state === 'review') onward();
  }
  // The slider and the two kinds of test go by the arrow keys, so they can spare it.
  if (e.key !== ' ' || (e.target as Element).closest('button, select, summary, input:not([type=range], [type=radio])')) return;
  e.preventDefault();
  if (state === 'off') void start();
  else if (state === 'ready') another();
  else if (state === 'playing') listen();
  else if (state === 'replaying') playback.stop();
  else if (state === 'review') onward();
});

// --- Pages -----------------------------------------------------------------------------------------------------------

/** Opens the page that the address asks for. */
function turnToPage(): void {
  page = location.hash === '#stats' ? 'stats' : 'test';
  document.body.dataset.page = page;
  for (const tab of document.querySelectorAll('.tabs a')) {
    if (tab.getAttribute('href') === `#${page}`) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  byId('sheet').inert = page !== 'test';
  scrollTo({ top: 0 });
  if (page === 'stats') {
    playback.stop();
    stats.open(settings.mode);
  }
  attend(page === 'test');
  keepTime();
}

/** Stops listening while nobody can see the score, and goes on when they are back. */
function attend(here: boolean): void {
  if (!here && mic?.isOpen && state !== 'review' && state !== 'replaying') {
    pause(INVITATION);
    resume = true;
  } else if (here && resume) {
    resume = false;
    void start();
  }
}

/** The player's progress has gone from this browser. */
function startOver(): void {
  last = null;
  if (state === 'review' || state === 'replaying') {
    // There is nothing left to look back at, so the Test page goes back to what is on the stand.
    resume = mic?.isOpen === true;
    pause(INVITATION);
    onward();
  } else enter(state);
  showBoard(settings.mode, settings.level);
  remind();
}

stats.onStartOver = () => {
  account.forget();
  startOver();
};
stats.isShared = () => account.isOwned;

// --- Account ---------------------------------------------------------------------------------------------------------

accountPanel(account);
account.onLeave = () => {
  startOver();
  stats.refresh();
};
account.onTests = () => {
  stats.refresh();
  // Nothing lights up or changes on the stand while somebody plays. The next piece shows it.
  if (state === 'playing' || state === 'review' || state === 'replaying') return;
  showBoard(settings.mode, settings.level);
  if (state !== 'turning') remind();
};

addEventListener('hashchange', turnToPage);

document.addEventListener('visibilitychange', () => {
  keepTime();
  // Whoever is in the middle of playing may well have the page in another window.
  if (document.hidden && state === 'ready') attend(false);
  else if (!document.hidden && page === 'test') {
    attend(true);
    if (awake) void keepAwake();
  }
});

async function open(): Promise<void> {
  turnToPage();
  showChoice();
  void view.dress(settings.staff, settings.style);
  if (page === 'stats') void liftCurtain();
  const before = settings.mode === 'read' && library.find((e) => e.id === settings.excerpt && e.level === settings.level);
  await turnTo(before ? openSheet(before) : nextSheet(settings.mode, settings.level, null));
  void liftCurtain();
  void curtainUp.then(() => account.resume());
  if (!(await Microphone.isAllowed())) return;
  // The page may only just have been given the microphone, in the middle of the sound check.
  if (!sessionStorage.getItem('checking') && (!settings.listen || settings.cents == null)) return;
  if (page === 'test') await start(false);
  else resume = true;
}

void open();
