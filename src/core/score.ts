/** One note the player is expected to strike. */
export interface ScoreNote {
  /** xml:id of the notehead in the engraved score. */
  id: string;
  midi: number;
  /** Position from the start of the excerpt, in quarter notes. */
  onset: number;
  /** Bar number as printed. */
  bar: number;
  /** Noteheads tied on to this one. They are held, not struck. */
  tied?: string[];
}

/** Notes struck together: a chord, or both hands landing on the same beat. */
export interface ScoreGroup {
  onset: number;
  bar: number;
  /** One entry per key on the piano. */
  keys: { midi: number; ids: string[]; tied?: string[] }[];
  /** Pitches an ornament here may add. Playing them is never wrong and leaving them out is never a miss. */
  ornaments?: number[];
  /** In Speed mode, whether another phrase begins here, and the beats of rest just before it. */
  first?: boolean;
  rest?: number;
}

const SAME_TIME = 1 / 48;

/** Two voices printed on the same key are one key press, so they become one entry with two noteheads. */
export function groupNotes(notes: readonly ScoreNote[]): ScoreGroup[] {
  const groups: ScoreGroup[] = [];
  for (const n of [...notes].sort((a, b) => a.onset - b.onset || a.midi - b.midi)) {
    let g = groups[groups.length - 1];
    if (!g || n.onset - g.onset > SAME_TIME) {
      g = { onset: n.onset, bar: n.bar, keys: [] };
      groups.push(g);
    }
    let key = g.keys.find((k) => k.midi === n.midi);
    if (key) key.ids.push(n.id);
    else g.keys.push((key = { midi: n.midi, ids: [n.id] }));
    if (n.tied) key.tied = [...(key.tied ?? []), ...n.tied];
  }
  return groups;
}

export const LETTERS = 'CDEFGAB';
/** Semitones from C up to each of those. */
export const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** The pitch of a key on a piano that is tuned to A440. */
export const hertz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Scientific pitch name, with middle C as C4. */
export function noteName(midi: number): string {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * The place of a note on the staff, as a count of white keys with middle C at 28. This goes by the letter that it is
 * printed with, or failing that the one it is usually given.
 */
export function stepOf(midi: number, letter: string = noteName(midi)): number {
  const i = LETTERS.indexOf(letter[0]!.toUpperCase());
  // C flat belongs to the octave above it, and B sharp to the one below.
  return 7 * (Math.round((midi - WHITE_KEYS[i]!) / 12) - 1) + i;
}
