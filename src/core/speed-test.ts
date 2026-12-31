import { METRES, printBars, type Metre, type Section } from './bars.ts';
import { moved, phrasesIn, read, same, type Material, type Staves, type Step } from './phrases.ts';
import { groupNotes, type ScoreGroup } from './score.ts';

export interface SpeedTest {
  mei: string;
  groups: ScoreGroup[];
  /** Key presses. */
  keys: number;
  /** The pieces that the phrases are from, in order. */
  from: Pick<Material, 'title' | 'composer'>[];
}

/** Beats in a test on which something is struck: about this many at level 1, and more with each level. */
const STEPS = 28;
const MORE = 4;
/** Key presses for each of those. Every test at a level has the same, or else the figures would go up and down by luck. */
const PRESSES = 1.2;
const DENSER = 0.07;
/** Phrases to choose from each time to keep to that. */
const CHOICE = 10;
/** How often a phrase is one note long, two notes and so on. */
const LENGTHS = [0.1, 0.15, 0.25, 0.3, 0.2];
/** One bar in this many comes up a beat short, and a rest fills it. */
const BARS_TO_A_REST = 3;
/** Once a stave has been empty for this many beats, it is its turn. */
const LONGEST_SILENCE = 10;
/** Tests in a key need this many pieces to choose from. */
const ENOUGH_PIECES = 5;
/** Nearly every piece at level 1 is in C, which has no key signature to read. So there they are moved to G and F as well. */
const FIRST_KEYS = [0, 1, -1];
/** From one level up a test changes halfway to another time or another key, and from another level up maybe to both. */
const CHANGES_FROM = 4;
const BOTH_FROM = 7;
/** Sharps or flats that a change of key may add or take away. */
const NEARBY = 3;
/** Lines that may be added above or below a stave to hold a note, up to level 7 and beyond. */
const LEDGERS = [3, 4];
/** After this many tries any phrase will do, and after this many there is no hope. */
const PATIENCE = [500, 5000] as const;

type Setting = Pick<Section, 'metre' | 'key'>;
const EITHER = [0, 1, 'both'] as const;

function pick<T>(from: readonly T[], random: () => number): T | undefined {
  return from[Math.floor(random() * from.length)];
}

/** Makes up a test for Speed mode: random phrases of one to five notes from the pieces of a level, set in full bars. */
export function speedTest(pieces: readonly Material[], level: number, random: () => number = Math.random): SpeedTest {
  const near = (key: number) => pieces.filter((p) => Math.abs(p.key - key) <= 1);
  const settings = plan(pieces, near, level, random);
  const steps = STEPS + MORE * (level - 1);
  const presses = PRESSES + DENSER * (level - 1);
  const most = LEDGERS[level > 7 ? 1 : 0]!;

  const from: SpeedTest['from'] = [];
  const used = new Set<string>();
  /** The beats at which phrases begin. */
  const begins = new Set<number>();
  /** Until when each stave has had something to play. */
  const busy: [number, number] = [0, 0];
  let last: Step | null = null;
  let staves: Staves = 'both';
  let [now, done, pressed, tries] = [0, 0, 0, 0];

  const sections = settings.map(({ metre, key }, s): Section => {
    const pool = near(key).map((piece) => ({ ...piece, beats: moved(read(piece.steps), level === 1 ? key - piece.key : 0) }));
    const left = settings.length - s;
    const bars = Math.max(2, Math.round((steps - done) / left / (metre.beats - 1 / BARS_TO_A_REST)));
    const rests = restsIn(left > 1 ? bars : bars - 1, Math.round(bars / BARS_TO_A_REST), metre, random);
    const beats: Section['beats'] = [];
    for (let at = 0; at < bars * metre.beats; at = beats.length) {
      if (rests.includes(at)) {
        beats.push(null);
        now++;
        continue;
      }
      if (++tries > PATIENCE[1]) throw new Error('There is too little to choose from.');
      const fussy = tries <= PATIENCE[0];
      const length = lengthAt(at, rests.find((r) => r > at) ?? bars * metre.beats, metre, random);
      // Hands take turns only where the bar has some weight, so that it is easy to see where they are.
      const waiting = (stave: number) => fussy && now - busy[stave]! >= LONGEST_SILENCE;
      const turns: readonly Staves[] = metre.strong.includes(at % metre.beats) ? EITHER.filter((on) => on === 'both' || !waiting(1 - on)) : [staves];
      const due = presses * (done + length) - pressed;
      const off = (phrase: Step[]) => Math.abs(phrase.flat(2).length - due);
      let best: { phrase: Step[]; piece: Material; on: Staves } | null = null;
      for (let i = 0; i < CHOICE; i++) {
        const [piece, on] = [pick(pool, random)!, pick(turns, random)!];
        const phrase = pick(phrasesIn(piece.beats, on, length, most), random);
        // Single notes are bound to come round again. Nothing else should, and nothing should be struck twice running.
        if (!phrase || (fussy && (used.has(JSON.stringify(phrase)) || same(last, phrase[0])))) continue;
        if (!best || off(phrase) < off(best.phrase)) best = { phrase, piece, on };
      }
      if (!best) continue;
      const { phrase, piece } = best;
      staves = best.on;
      if (length > 1) used.add(JSON.stringify(phrase));
      last = phrase.at(-1)!;
      from.push({ title: piece.title, composer: piece.composer });
      begins.add(now);
      beats.push(...phrase);
      now += length;
      done += length;
      pressed += phrase.flat(2).length;
      for (const stave of [0, 1]) if (staves !== 1 - stave) busy[stave] = now;
    }
    return { metre, key, beats };
  });

  const { mei, notes } = printBars(sections);
  const groups = groupNotes(notes).map((group, i, all): ScoreGroup => {
    const rest = i ? group.onset - all[i - 1]!.onset - 1 : 0;
    return { ...group, ...(begins.has(group.onset) && { first: true }), ...(rest && { rest }) };
  });
  return { mei, groups, keys: groups.reduce((sum, g) => sum + g.keys.length, 0), from };
}

/** The time and key that a test opens in, and what it changes to halfway, if it does. */
function plan(pieces: readonly Material[], near: (key: number) => Material[], level: number, random: () => number): Setting[] {
  const metres = level < CHANGES_FROM ? METRES.slice(0, 2) : METRES;
  // Every key comes up as often as any other. If common keys came up more, many tests would be in C.
  const keys = [...new Set(level === 1 ? FIRST_KEYS : pieces.map((p) => p.key))].filter((key) => near(key).length >= Math.min(ENOUGH_PIECES, pieces.length));
  const [metre, key] = [pick(metres, random)!, pick(keys, random) ?? pick(pieces, random)!.key];
  if (level < CHANGES_FROM) return [{ metre, key }];

  // In crotchets, 2/2 reads just like 4/4.
  const otherMetre = pick(metres.filter((m) => m.beats !== metre.beats), random)!;
  const otherKey = pick(keys.filter((k) => k !== key && Math.abs(k - key) <= NEARBY), random);
  const changes: Setting[] = [];
  // C has no key signature to read, so a test that opens in C goes on to another key.
  if (key || otherKey == null) changes.push({ metre: otherMetre, key });
  if (otherKey != null) changes.push({ metre, key: otherKey });
  if (otherKey != null && level >= BOTH_FROM) changes.push({ metre: otherMetre, key: otherKey });
  return [{ metre, key }, pick(changes, random)!];
}

/** Picks beats to rest on, each the last of its bar and spread out over the bars. */
function restsIn(bars: number, count: number, { beats }: Metre, random: () => number): number[] {
  const edge = (i: number) => Math.floor((i * bars) / count);
  return Array.from({ length: count }, (_, i) => (edge(i) + 1 + Math.floor(random() * (edge(i + 1) - edge(i)))) * beats - 1);
}

/** Picks a length for a phrase that begins on a beat. Most phrases end with a bar or half of one, or just before a rest. */
function lengthAt(at: number, end: number, { beats, strong }: Metre, random: () => number): number {
  const weights = LENGTHS.map((share, i) => {
    const to = at + i + 1;
    if (to > end) return 0;
    return share * (to === end || to % beats === 0 ? 5 : strong.includes(to % beats) ? 2 : to === end - 1 ? 0.3 : 0.6);
  });
  let left = random() * weights.reduce((a, b) => a + b, 0);
  return 1 + Math.max(0, weights.findIndex((w) => (left -= w) < 0));
}
