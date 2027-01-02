import { addUp, type IntervalLog } from './core/intervals.ts';
import { totalAccuracy, type Mode, type Scores } from './core/scores.ts';
import type { Measure, Step } from './core/slow-keys.ts';

/**
 * What the browser remembers between visits. All of it stays on this computer, unless the player signs in. Then their tests
 * are kept in their account as well, see account/sync.ts.
 */

export interface PastResult extends Scores {
  mode: Mode;
  level: number;
  /** Null for random phrases. */
  excerpt: string | null;
  /** ISO date and time. */
  at: string;
  seconds: number;
}

export interface Settings {
  mode: Mode;
  level: number;
  /** Id of the excerpt last shown in Read mode. */
  excerpt: string | null;
  /** Staff height in pixels. */
  staff: number;
  /** Id of the house style the score is engraved in. */
  style: string;
  /** Whether to listen as soon as the page opens. Pausing turns this off, and starting turns it on. */
  listen: boolean;
  /** The piano's pitch in cents from A440, once it has been measured. */
  cents: number | null;
  /** How loud the player sounds through this microphone. See dynamicScore. */
  loudness: number | null;
  /** How loud a note of theirs usually is, in dB, whatever it says in the score. See loudnessOf. */
  noteLevel: number | null;
  microphone: string | null;
  /** Whether to highlight the weakest intervals in the score. */
  highlight: boolean;
  /** Whether a metronome ticks in Read mode. */
  metronome: boolean;
  /** What the keyboard on the Stats page is coloured by. */
  heat: Measure;
  /** What the charts show besides the tests: a line from each to the next, the line of best fit, and the forecast. */
  joined: boolean;
  bestFit: boolean;
  forecast: boolean;
}

const RESULTS = 'sightspeed.results.v2';
const RESULTS_BEFORE = 'sightspeed.results.v1';
const STEPS = 'sightspeed.steps.v1';
const INTERVALS = 'sightspeed.intervals.v1';
const SETTINGS = 'sightspeed.settings.v2';
const SETTINGS_BEFORE = 'sightspeed.settings.v1';
const SEEN = 'sightspeed.seen.v1';
const DEFAULTS: Settings = {
  mode: 'speed',
  level: 1,
  excerpt: null,
  // A phone has to show smaller music to fit a bar or two on a line.
  staff: innerWidth < 600 ? 32 : 44,
  style: 'modern',
  listen: true,
  cents: null,
  loudness: null,
  noteLevel: null,
  microphone: null,
  highlight: true,
  metronome: false,
  heat: 'speed',
  joined: true,
  bestFit: true,
  forecast: true,
};

function read<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows may refuse. The app still works, it just won't remember.
  }
}

export function loadSettings(): Settings {
  const { style, ...before } = read<Partial<Settings>>(SETTINGS_BEFORE, {});
  // Everyone had Urtext at first, so only another style was a choice.
  const chosen = style && style !== 'urtext' ? { style } : {};
  const settings = { ...DEFAULTS, ...before, ...chosen, ...read<Partial<Settings>>(SETTINGS, {}) };
  // Until the first version that minded noise, only tests in Read mode told how loud somebody was, for ppp. Most music is about 16 dB louder.
  if (settings.loudness != null) settings.noteLevel ??= settings.loudness + 16;
  return settings;
}
export const saveSettings = (s: Settings): void => write(SETTINGS, s);

/** Every finished attempt, the latest at the end. Totals are worked out afresh, since the first ones went by another rule. */
export const allResults = (): PastResult[] => read<PastResult[]>(RESULTS, []).map((r) => (r.mode === 'read' ? { ...r, total: totalAccuracy(r) } : r));
/** Finished attempts in this mode and at this level, the latest at the end. */
export const pastResults = (mode: Mode, level: number): PastResult[] => allResults().filter((r) => r.mode === mode && r.level === level);
export const addResult = (r: PastResult): void => write(RESULTS, [...allResults(), r].slice(-4000));

/** How it went with each key in the latest tests, the last one at the end. */
export const pastSteps = (): Step[][] => read<{ at: string; steps: Step[] }[]>(STEPS, []).map((t) => t.steps);
export const addSteps = (at: string, steps: Step[]): void => write(STEPS, [...read<unknown[]>(STEPS, []), { at, steps }].slice(-200));

/** What came of the intervals in one test or more, since `at`. */
export interface IntervalEntry extends IntervalLog {
  at: string;
  tests: number;
}

/** Tests whose intervals are kept one by one. Those before them are added up, so that none is ever lost. */
const ONE_BY_ONE = 1000;

/** What came of each interval in every test, the last one at the end. */
export const pastIntervals = (): IntervalEntry[] => read(INTERVALS, []);
export const addIntervals = (at: string, log: IntervalLog): void => write(INTERVALS, shorten([...pastIntervals(), { at, tests: 1, ...log }]));
function shorten(all: IntervalEntry[]): IntervalEntry[] {
  const old = all.splice(0, Math.max(0, all.length - ONE_BY_ONE));
  return [...(old.length ? [{ at: old[0]!.at, tests: old.reduce((sum, t) => sum + t.tests, 0), ...addUp(old) }] : []), ...all];
}

/** All there is to remember about one test. */
export interface Test {
  at: string;
  /** Missing where only the intervals of several tests are left, added up. */
  result?: PastResult;
  steps?: Step[];
  intervals?: IntervalEntry;
}

/** Every test, the last one at the end. */
export function allTests(): Test[] {
  const steps = new Map(read<{ at: string; steps: Step[] }[]>(STEPS, []).map((t) => [t.at, t.steps]));
  const intervals = new Map<string, IntervalEntry>();
  const summaries: Test[] = [];
  for (const entry of pastIntervals()) {
    if (entry.tests > 1) summaries.push({ at: entry.at, intervals: entry });
    else intervals.set(entry.at, entry);
  }
  return [...summaries, ...read<PastResult[]>(RESULTS, []).map((result) => ({ at: result.at, result, steps: steps.get(result.at), intervals: intervals.get(result.at) }))];
}

const byTime = (a: { at: string }, b: { at: string }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/** Whether this test is in the log. Nothing tells when it comes to intervals that were added up. */
export const hasTest = (t: Test): boolean => t.result != null && read<PastResult[]>(RESULTS, []).some((r) => r.at === t.at);

/** Adds tests that were played elsewhere, in their place in time. Leaves out those that are here already, and says whether any were new. */
export function mergeTests(tests: readonly Test[]): boolean {
  const here = new Set(read<PastResult[]>(RESULTS, []).map((r) => r.at));
  const fresh = tests.filter((t) => !t.result || !here.has(t.at));
  if (!fresh.length) return false;
  write(RESULTS, [...read<PastResult[]>(RESULTS, []), ...fresh.flatMap((t) => t.result ?? [])].sort(byTime).slice(-4000));
  write(STEPS, [...read<{ at: string }[]>(STEPS, []), ...fresh.flatMap((t) => (t.steps ? { at: t.at, steps: t.steps } : []))].sort(byTime).slice(-200));
  write(INTERVALS, shorten([...pastIntervals(), ...fresh.flatMap((t) => t.intervals ?? [])].sort(byTime)));
  return true;
}

/** Deletes the tests this is true of, and says whether there were any. */
export function dropTests(which: (test: Test) => boolean): boolean {
  const all = allTests();
  const keep = all.filter((t) => !which(t));
  if (keep.length === all.length) return false;
  for (const key of [RESULTS, STEPS, INTERVALS]) write(key, []);
  mergeTests(keep);
  return true;
}

/** Ids of the excerpts shown so far, the latest at the end. */
export const seenExcerpts = (): string[] => read<string[]>(SEEN, []);
export const markSeen = (id: string): void => write(SEEN, [...seenExcerpts().filter((x) => x !== id), id].slice(-1000));

/** Deletes everything about a player's progress, so that they can start over. Settings are not progress, so those stay. */
export function deleteProgress(): void {
  for (const key of [RESULTS, RESULTS_BEFORE, STEPS, INTERVALS, SEEN]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Where nothing can be deleted, nothing was kept in the first place.
    }
  }
}
