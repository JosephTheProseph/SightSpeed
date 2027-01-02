import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { KINDS } from './core/intervals.ts';
import { WHITE_KEYS } from './core/score.ts';
import type { Settings, Test } from './store.ts';

/**
 * A player's tests and settings, packed into an address. A browser keeps them for the address they were made at, so when the
 * site moves, they have to travel in the link to the new one. No server gets to see what comes after the #.
 */
export interface Luggage {
  tests: Test[];
  settings: Partial<Settings>;
}

const MARK = '#bring=';
/** Nobody has played more than this, so it must be a prank. */
const MOST_BYTES = 2 ** 25;

export const hasLuggage = (hash: string): boolean => hash.startsWith(MARK);

export function pack({ tests, settings }: Luggage): string {
  const bytes = deflateSync(strToU8(JSON.stringify({ tests, settings })), { level: 9 });
  return MARK + btoa(strFromU8(bytes, true)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * What somebody has brought along, or null if it can't be read. Anyone can make up such an address, so whatever this app
 * could not have written itself is left out.
 */
export function unpack(hash: string): Luggage | null {
  try {
    const bytes = strToU8(atob(hash.slice(MARK.length).replaceAll('-', '+').replaceAll('_', '/')), true);
    const { tests, settings } = JSON.parse(strFromU8(inflateSync(bytes, { out: new Uint8Array(MOST_BYTES) })));
    return { tests: tests.filter(isTest), settings: Object.fromEntries(Object.entries(settings ?? {}).filter(([key, value]) => SETTINGS[key]?.(value))) };
  } catch {
    return null;
  }
}

type Check = (x: any) => boolean;
const isNumber = (x: unknown, from: number, to: number): x is number => typeof x === 'number' && x >= from && x <= to;
const isWhole = (x: unknown, from: number, to: number): x is number => isNumber(x, from, to) && Number.isInteger(x);
const isShare: Check = (x) => x === null || isNumber(x, 0, 1);
const isSwitch: Check = (x) => typeof x === 'boolean';
const isLevel: Check = (x) => isWhole(x, 1, 10);
const isMode: Check = (x) => x === 'speed' || x === 'read';
const isKey: Check = (x) => isWhole(x, 21, 108);

const isTest: Check = ({ at, result, steps, intervals }) =>
  typeof at === 'string' &&
  /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) &&
  (result || intervals) &&
  (result === undefined || (result.at === at && isResult(result))) &&
  (steps === undefined || (Array.isArray(steps) && steps.every(isStep))) &&
  (intervals === undefined || (intervals.at === at && isWhole(intervals.tests, 1, 1e6) && KINDS.every((kind) => Object.entries(intervals[kind]).every(isCount))));

const isResult: Check = ({ mode, level, excerpt, seconds, npm, accuracy, tempo, dynamics, total }) =>
  isMode(mode) &&
  isLevel(level) &&
  (excerpt === null || (typeof excerpt === 'string' && /^[a-z\d-]{1,80}$/.test(excerpt))) &&
  isNumber(seconds, 0, 1e5) &&
  isNumber(npm, 0, 1e5) &&
  isNumber(accuracy, 0, 1) &&
  [tempo, dynamics, total].every(isShare);

const isStep: Check = ([where, ...presses]) =>
  isWhole(where, 0, 2) && presses.every((press: unknown) => Array.isArray(press) && press.length <= 2 && isKey(press[0]) && (press[1] == null || isNumber(press[1], 0, 1e7)));

const isCount: Check = ([distance, [asked, right, ...slips]]) =>
  /^-?\d{1,2},-?\d{1,2}$/.test(distance) && isWhole(asked, 1, 1e7) && isWhole(right, 0, asked) && (right === asked || slips.length > 0) && slips.every(isSlip);

/** A mistake is printed on a stave, so both notes need a place there that fits the key. */
const isSlip: Check = ([midi, step, toMidi, toStep, instead]) =>
  [[midi, step], [toMidi, toStep]].every(([m, s]) => isKey(m) && isWhole(s, 0, 70) && Math.abs(m - 12 * Math.floor(s / 7) - WHITE_KEYS[s % 7]! - 12) <= 2) && (instead == null || isWhole(instead, -99, 99));

/** The microphone is missing, because its name is another one at every address. So is whether to start listening at once. */
const SETTINGS: Record<string, Check> = {
  mode: isMode,
  level: isLevel,
  staff: (x) => isWhole(x, 20, 80),
  style: (x) => /^[a-z]{1,20}$/.test(x),
  cents: (x) => isNumber(x, -100, 100),
  loudness: (x) => isNumber(x, -200, 200),
  noteLevel: (x) => isNumber(x, -200, 200),
  highlight: isSwitch,
  metronome: isSwitch,
  heat: (x) => x === 'speed' || x === 'accuracy',
  joined: isSwitch,
  bestFit: isSwitch,
  forecast: isSwitch,
};
