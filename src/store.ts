import { totalAccuracy, type Mode, type Scores } from './core/scores.ts';
import type { Step } from './core/slow-keys.ts';

/** What the browser remembers between visits. Everything here stays on this computer. */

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
  microphone: string | null;
  /** Whether to highlight the slowest notes in the score. */
  highlight: boolean;
  /** What the charts show besides the tests: a line from each to the next, the line of best fit, and the forecast. */
  joined: boolean;
  bestFit: boolean;
  forecast: boolean;
}

const RESULTS = 'sightspeed.results.v2';
const RESULTS_BEFORE = 'sightspeed.results.v1';
const STEPS = 'sightspeed.steps.v1';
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
  microphone: null,
  highlight: true,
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
  return { ...DEFAULTS, ...before, ...chosen, ...read<Partial<Settings>>(SETTINGS, {}) };
}
export const saveSettings = (s: Settings): void => write(SETTINGS, s);

/** Every finished attempt, the latest at the end. Totals are worked out afresh, since the first ones went by another rule. */
export const allResults = (): PastResult[] => read<PastResult[]>(RESULTS, []).map((r) => (r.mode === 'read' ? { ...r, total: totalAccuracy(r) } : r));
/** Finished attempts in this mode and at this level, the latest at the end. */
export const pastResults = (mode: Mode, level: number): PastResult[] => allResults().filter((r) => r.mode === mode && r.level === level);
export const addResult = (r: PastResult): void => write(RESULTS, [...allResults(), r].slice(-4000));

/** How long each key took in the latest Speed tests, the last one at the end. */
export const pastSteps = (): Step[][] => read<{ at: string; steps: Step[] }[]>(STEPS, []).map((t) => t.steps);
export const addSteps = (at: string, steps: Step[]): void => write(STEPS, [...read<unknown[]>(STEPS, []), { at, steps }].slice(-200));

/** Ids of the excerpts shown so far, the latest at the end. */
export const seenExcerpts = (): string[] => read<string[]>(SEEN, []);
export const markSeen = (id: string): void => write(SEEN, [...seenExcerpts().filter((x) => x !== id), id].slice(-1000));

/** Deletes everything about a player's progress, so that they can start over. Settings are not progress, so those stay. */
export function deleteProgress(): void {
  for (const key of [RESULTS, RESULTS_BEFORE, STEPS, SEEN]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Where nothing can be deleted, nothing was kept in the first place.
    }
  }
}
