/** What the browser remembers between visits. Everything here stays on this computer. */

export interface PastResult {
  excerpt: string;
  level: number;
  /** ISO date and time. */
  at: string;
  npm: number;
  accuracy: number;
  seconds: number;
  /** False if the player stopped before the end. */
  complete: boolean;
}

export interface Settings {
  level: number;
  /** Id of the excerpt last shown. */
  excerpt: string | null;
  /** Staff height in pixels. */
  staff: number;
  /** Id of the house style the score is engraved in. */
  style: string;
  /** Whether to listen as soon as the page opens. Pausing turns this off, and starting turns it on. */
  listen: boolean;
  /** The piano's pitch in cents from A440, once it has been measured. */
  cents: number | null;
  microphone: string | null;
}

const RESULTS = 'sightspeed.results.v1';
const SETTINGS = 'sightspeed.settings.v1';
const SEEN = 'sightspeed.seen.v1';
// A phone has to show smaller music to fit a bar or two on a line.
const DEFAULTS: Settings = { level: 1, excerpt: null, staff: innerWidth < 600 ? 32 : 44, style: 'urtext', listen: true, cents: null, microphone: null };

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

export const loadSettings = (): Settings => ({ ...DEFAULTS, ...read<Partial<Settings>>(SETTINGS, {}) });
export const saveSettings = (s: Settings): void => write(SETTINGS, s);
export const pastResults = (): PastResult[] => read<PastResult[]>(RESULTS, []);

export function addResult(r: PastResult): void {
  write(RESULTS, [...pastResults(), r].slice(-2000));
}

/** Ids of the excerpts shown so far, the latest at the end. */
export const seenExcerpts = (): string[] => read<string[]>(SEEN, []);
export const markSeen = (id: string): void => write(SEEN, [...seenExcerpts().filter((x) => x !== id), id].slice(-1000));
