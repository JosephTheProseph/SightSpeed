import { beforeAll, describe, expect, test } from 'vitest';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import type { Dynamics, Tempo } from '../src/core/expression.ts';
import type { ScoreNote } from '../src/core/score.ts';
// @ts-expect-error A plain script without types.
import { convert, crop, readMarks } from '../tools/build-excerpts.mjs';
import { readPage } from './reading.ts';

interface Converted {
  mei: string;
  notes: ScoreNote[];
  ornaments: { from: number; to: number; midi: number[] }[];
  bars: number[];
  tempo: Tempo[];
  dynamics: Dynamics;
  steps: string;
  key: number | null;
}

const note = (step: string, octave: number, duration: number, more: { staff?: number; alter?: number; before?: string; after?: string; chord?: boolean } = {}) =>
  `<note>${more.before ?? ''}${more.chord ? '<chord/>' : ''}<pitch><step>${step}</step>${more.alter ? `<alter>${more.alter}</alter>` : ''}<octave>${octave}</octave></pitch>` +
  (more.before?.includes('grace') ? '' : `<duration>${duration}</duration>`) +
  `<voice>${more.staff === 2 ? 5 : 1}</voice><type>${{ 1: 'eighth', 2: 'quarter', 4: 'half', 8: 'whole' }[duration]}</type><staff>${more.staff ?? 1}</staff>${more.after ?? ''}</note>`;

/** Four bars in D major for two hands. Bar 3 has a tie from bar 2, a grace note and a trill; bar 4 an 8va line. */
const XML = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>2</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
<direction><direction-type><words>Allegro</words></direction-type></direction>${note('D', 5, 8)}<backup><duration>8</duration></backup>${note('D', 3, 8, { staff: 2 })}</measure>
<measure number="2">${note('F', 5, 4, { alter: 1 })}${note('A', 5, 4, { after: '<notations><tied type="start"/></notations>', before: '' })}<backup><duration>8</duration></backup>${note('D', 3, 4, { staff: 2 })}${note('F', 3, 4, { staff: 2, alter: 1, chord: true })}${note('A', 2, 4, { staff: 2 })}</measure>
<measure number="3">${note('A', 5, 2, { after: '<notations><tied type="stop"/></notations>' })}${note('G', 5, 2)}${note('C', 5, 1, { alter: 1, before: '<grace/>' })}${note('D', 5, 4, { after: '<notations><ornaments><trill-mark/></ornaments></notations>' })}<backup><duration>8</duration></backup>${note('E', 3, 8, { staff: 2 })}</measure>
<measure number="4"><direction><direction-type><octave-shift type="down" size="8" number="1"/></direction-type><staff>1</staff></direction>${note('D', 6, 8)}<direction><direction-type><octave-shift type="stop" size="8" number="1"/></direction-type><staff>1</staff></direction><backup><duration>8</duration></backup>${note('D', 2, 8, { staff: 2 })}</measure>
</part></score-partwise>`;

/** MusicXML wants a <tie> beside each <tied>. */
const TIED = XML.replace(/(<duration>\d+<\/duration>)(<voice>1<\/voice><type>\w+<\/type><staff>1<\/staff><notations><tied type="(start|stop)"\/>)/g, '$1<tie type="$3"/>$2');

/** One stave in C, a bar for each argument: a list of notes, <backup>s and other signs. Two divisions to a quarter note. */
const stave = (...bars: string[]) =>
  `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name/></score-part></part-list><part id="P1">${bars
    .map((bar, i) => `<measure number="${i + 1}">${i ? '' : '<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'}${bar}</measure>`)
    .join('')}</part></score-partwise>`;
const back = (duration: number) => `<backup><duration>${duration}</duration></backup>`;
const rest = (duration: number, voice = 1) => `<note><rest/><duration>${duration}</duration><voice>${voice}</voice><type>${{ 2: 'quarter', 4: 'half' }[duration]}</type></note>`;
const second = (xml: string) => xml.replaceAll('<voice>1</voice>', '<voice>2</voice>');
const stems = (way: 'up' | 'down', xml: string) => xml.replaceAll('<staff>', `<stem>${way}</stem><staff>`);
const octaveUp = (type: 'down' | 'stop') => `<direction><direction-type><octave-shift type="${type}" size="8" number="1"/></direction-type></direction>`;

let toolkit: VerovioToolkit;
beforeAll(async () => {
  toolkit = new VerovioToolkit(await createVerovioModule());
});
type Options = { lastBeats?: number; time?: string; fix?: string[]; tempo?: string; dynamics?: string };
const make = (xml: string, bars: string, { tempo = 'Lento q=60', dynamics = `${parseInt(bars)} mf`, ...more }: Options = {}): Converted =>
  convert(toolkit, crop(xml, bars, more), readMarks(bars, tempo, dynamics));
const build = (bars: string, more?: Options) => make(TIED, bars, more);
const played = (c: Converted) => c.notes.map((n) => [n.onset, n.midi]);
/** What someone reading the page would press, which has to be what the test asks for. */
const read = (c: Converted) => {
  const page = readPage(c.mei);
  return c.notes.map((n) => [n.onset, page.get(n.id)]);
};
/** The notes on the page in order, as in "c5 f5s", with the signs that are printed. */
const printed = (c: Converted) => [...c.mei.matchAll(/<note ([^>]*?)(\/>|>(.*?)<\/note>)/g)].map(([, note, , inside = '']) => {
  const get = (a: string, from = note!) => new RegExp(`(?:^| )${a}="([^"]*)"`).exec(from)?.[1] ?? '';
  return get('pname') + get('oct') + (get('accid') || get('accid', inside));
}).join(' ');

describe('build-excerpts', () => {
  test('lists every note to play, in order, counting tied notes once', () => {
    expect(played(build('1-4'))).toEqual([
      [0, 50],
      [0, 74],
      [4, 50],
      [4, 54],
      [4, 78],
      [6, 45],
      [6, 81],
      [8, 52],
      [9, 79],
      [10, 74],
      [12, 38],
      [12, 86],
    ]);
  });

  test('carries clefs, key and time signature into an excerpt from the middle', () => {
    const c = build('3-4');
    expect(played(c)).toEqual([
      [0, 52],
      [0, 81],
      [1, 79],
      [2, 74],
      [4, 38],
      [4, 86],
    ]);
    expect(c.mei).toMatch(/<clef[^>]*shape="F"|clef.shape="F"/);
    expect(c.mei).toMatch(/sig="2s"/);
  });

  test('can leave out a first ending', () => {
    const c = build('1-2, 4');
    expect(played(c).slice(-3)).toEqual([
      [6, 81],
      [8, 38],
      [8, 86],
    ]);
  });

  test('can stop part of the way through the last bar', () => {
    expect(played(build('1-2', { lastBeats: 2 })).at(-1)).toEqual([4, 78]);
  });

  test('can correct a wrong note or put back a missing one', () => {
    const c = build('2', { fix: ['2 A2 Bb2'] });
    expect(played(c)).toContainEqual([2, 46]);
    expect(c.mei).toMatch(/accid="f"/);
    expect(played(build('2', { fix: ['2 F#3 F#3+A3'] })).slice(0, 4)).toEqual([
      [0, 50],
      [0, 54],
      [0, 57],
      [0, 78],
    ]);
    expect(() => build('2', { fix: ['2 C2 D2'] })).toThrow('Found nothing to correct for "2 C2 D2"');
  });

  test('keeps 8va lines but drops words and the name of the instrument', () => {
    const { mei } = build('1-4');
    expect(mei).toContain('<octave');
    expect(mei).not.toContain('Allegro');
    expect(mei).not.toMatch(/<label[^>]*>\s*Piano/);
  });

  test('keeps the beat through rolled chords and runs of grace notes', () => {
    const plain = played(build('1-4'));
    const rolled = TIED.replaceAll('<staff>2</staff>', '<staff>2</staff><notations><arpeggiate/></notations>').replace(/<note><grace\/>.*?<\/note>/, '$&$&');
    expect(played(make(rolled, '1-4'))).toEqual(plain);
  });

  test('allows for the extra notes of trills and grace notes', () => {
    const { ornaments } = build('1-4');
    expect(ornaments).toContainEqual({ from: 10, to: 12, midi: [72, 73, 74, 75, 76] });
    expect(ornaments).toContainEqual({ from: 10, to: 10, midi: [73] });
  });

  test('remembers which note a tied one belongs to', () => {
    const { notes, mei } = build('1-4');
    const tie = notes.find((n) => n.tied);
    expect(tie).toMatchObject({ midi: 81, onset: 6 });
    expect(mei).toContain(`xml:id="${tie!.tied![0]}"`);
  });

  test('gives every note an id that is in the engraving', () => {
    const { mei, notes } = build('1-4');
    for (const n of notes) expect(mei).toContain(`xml:id="${n.id}"`);
  });
});

describe('corrections', () => {
  const same = note('E', 5, 2) + note('E', 5, 2) + note('E', 5, 4);
  const sharp = (xml: string) => xml.replace('<staff>', '<accidental>sharp</accidental><staff>');

  test('can change just the note at one place in the bar', () => {
    expect(printed(make(stave(same), '1', { fix: ['1@1 E5 F5'] }))).toBe('e5 f5 e5');
  });

  test('print the signs that are needed after the change, and no others', () => {
    const plain = stave(note('F', 5, 2) + note('F', 5, 2) + note('G', 5, 4));
    expect(printed(make(plain, '1', { fix: ['1@0 F5 F#5'] }))).toBe('f5s f5n g5');
    const marked = stave(sharp(note('F', 5, 2, { alter: 1 })) + note('F', 5, 2, { alter: 1 }) + note('G', 5, 4));
    expect(printed(make(marked, '1', { fix: ['1 F#5 F5'] }))).toBe('f5 f5 g5');
    expect(printed(make(marked, '1', { fix: ['1@0 F#5 F5'] }))).toBe('f5 f5s g5');
  });

  test('can take a rest off the page', () => {
    const rests = (c: Converted) => c.mei.match(/<rest/g)?.length ?? 0;
    const xml = stave(rest(2) + note('E', 5, 2) + rest(2) + note('E', 5, 2));
    const c = make(xml, '1', { fix: ['1@2 rest -'] });
    expect([rests(make(xml, '1')), rests(c)]).toEqual([2, 1]);
    expect(played(c)).toEqual(played(make(xml, '1')));
  });

  test('that look wrong are refused', () => {
    expect(() => build('2', { fix: ['A2 B2'] })).toThrow('A correction looks like "9 F3 F#3"');
    expect(() => build('2', { fix: ['2 A2 H2'] })).toThrow('"H2" is not a note');
  });
});

describe('what is on the page', () => {
  test('leaves out notes that the file hides, without losing the beat', () => {
    for (const how of ['print-object="no"', 'color="#FFFFFF"']) {
      const c = make(stave(note('C', 5, 2) + note('D', 5, 2).replace('<note>', `<note ${how}>`) + note('E', 5, 4)), '1');
      expect(printed(c)).toBe('c5 e5');
      expect(played(c)).toEqual([[0, 72], [2, 76]]);
    }
  });

  test('names each note of a chord once', () => {
    expect(printed(make(stave(note('C', 5, 8) + note('E', 5, 8, { chord: true }) + note('C', 5, 8, { chord: true })), '1'))).toBe('c5 e5');
  });

  test('lets two voices start together when rounded lengths do not add up', () => {
    const triplet = ['C', 'D', 'E'].map((s) => note(s, 5, 2).replace('<duration>2<', '<duration>33<')).join('');
    const bar = stave(triplet + back(100) + second(note('C', 4, 2).replace('<duration>2<', '<duration>100<'))).replace('<divisions>2<', '<divisions>100<');
    expect(crop(bar, '1')).toContain('<backup><duration>99</duration></backup>');
  });

  test('shows each clef, key and time signature once, and only where it matters', () => {
    const clef = (sign: 'G' | 'F') => `<attributes><clef><sign>${sign}</sign><line>${sign === 'G' ? 2 : 4}</line></clef></attributes>`;
    const clefs = (xml: string, bars: string) => [...make(xml, bars).mei.matchAll(/<clef [^>]*shape="(.)"/g)].map((m) => m[1]).join('');
    const whole = note('C', 5, 8);
    expect(clefs(stave(whole, clef('G') + whole), '1-2')).toBe('G');
    expect(clefs(stave(whole, clef('F') + whole), '1-2')).toBe('GF');
    // One at the very start takes the place of the one from before, also behind a bar line sign.
    expect(clefs(stave(whole, `<barline location="left"><bar-style>heavy-light</bar-style></barline>${clef('F')}${whole}`), '2')).toBe('F');
    // One at the very end would be for music that is not there.
    expect(clefs(stave(whole + clef('F'), whole), '1')).toBe('G');
  });

  test('can add a time signature to a file without one', () => {
    const bare = stave(note('C', 5, 4) + note('D', 5, 2)).replace(/<time>.*?<\/time>/, '');
    expect(make(bare, '1', { time: '3/4' }).mei).toContain('<meterSig count="3" unit="4"');
  });

  test('joins the two staves with a brace', () => {
    expect(build('1-4').mei).toMatch(/<staffGrp bar.thru="true"><grpSym symbol="brace"\/>/);
  });

  test('has one double line, at the end', () => {
    const line = '<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>';
    const { mei } = make(stave(note('C', 5, 8) + line, note('D', 5, 8), note('E', 5, 8) + line), '1-3');
    expect([...mei.matchAll(/<measure ([^>]*)>/g)].map(([, m]) => /right="(\w+)"/.exec(m!)?.[1])).toEqual([undefined, undefined, 'dbl']);
  });

  test('has no pauses, and no brackets around notes or signs', () => {
    const marked = note('F', 5, 8, { alter: 1, after: '<notations><fermata/></notations>' }).replace('<staff>', '<accidental parentheses="yes">sharp</accidental><notehead parentheses="yes">normal</notehead><staff>');
    const { mei } = make(stave(marked), '1');
    expect(mei).not.toMatch(/fermata|enclose|head\.mod/);
    expect(mei).toContain('accid="s"');
  });

  test('has no rests for a voice that is silent all through the bar', () => {
    const { mei } = make(stave(note('C', 5, 8) + back(8) + rest(4, 2) + rest(4, 2)), '1');
    expect(mei).not.toContain('<rest');
    expect(mei).toContain('<space');
  });

  test('puts the voice with its stems up first when two share a range', () => {
    const bar = stems('down', note('C', 5, 4) + note('G', 5, 4)) + back(8) + second(stems('up', note('D', 5, 4) + note('E', 5, 4)));
    expect(printed(make(stave(bar), '1'))).toBe('d5 e5 c5 g5');
    // Of two that keep apart, the higher goes first whatever the stems.
    const apart = stems('up', note('C', 4, 8)) + back(8) + second(stems('down', note('C', 6, 8)));
    expect(printed(make(stave(apart), '1'))).toBe('c6 c4');
  });

  test('ends a beam where the excerpt ends', () => {
    const beam = ['begin', 'continue', 'continue', 'end'].map((b, i) => note('CDEF'[i]!, 5, 1).replace('</note>', `<beam number="1">${b}</beam></note>`)).join('');
    const { mei } = make(stave(note('C', 5, 4) + beam), '1', { lastBeats: 3.5 });
    expect(mei).toMatch(/<beam><note [^>]*pname="c"[^>]*\/><note [^>]*pname="d"[^>]*\/><note [^>]*pname="e"[^>]*\/><\/beam>/);
    expect(mei).not.toContain('beamSpan');
  });
});

describe('8va lines', () => {
  const upper = note('D', 6, 4) + note('E', 6, 4);

  test('cover the notes that sound an octave higher than printed', () => {
    const c = make(stave(note('C', 5, 4) + octaveUp('down') + note('D', 6, 4) + octaveUp('stop')), '1');
    expect(printed(c)).toBe('c5 d5');
    expect(read(c)).toEqual(played(c));
  });

  test('run to the end when that cuts them off', () => {
    const c = make(stave(note('C', 5, 4) + octaveUp('down') + note('D', 6, 4), upper + octaveUp('stop')), '1');
    expect(c.mei).toMatch(/<octave [^>]*endid=/);
    expect(printed(c)).toBe('c5 d5');
    expect(read(c)).toEqual(played(c));
  });

  test('are left out when the end comes before their first note', () => {
    const c = make(stave(note('C', 5, 4) + octaveUp('down') + note('D', 6, 4), upper + octaveUp('stop')), '1', { lastBeats: 2 });
    expect(c.mei).not.toContain('<octave');
    expect(read(c)).toEqual(played(c));
  });

  test('cover every voice on the stave, for as long as they last', () => {
    const c = make(stave(note('C', 6, 4) + octaveUp('down') + note('D', 6, 4) + octaveUp('stop') + back(8) + second(note('E', 5, 4) + note('F', 6, 2) + note('G', 6, 2)), note('C', 5, 8)), '1-2');
    expect(printed(c)).toBe('c6 d5 e5 f5 g5 c5');
    expect(read(c)).toEqual(played(c));
  });
});

test('grace notes at the end of a bar go with the first notes of the next', () => {
  const grace = (step: string) => note(step, 5, 1, { before: '<grace/>' });
  const c = make(stave(note('D', 5, 8) + grace('C') + grace('D') + back(8) + second(note('B', 3, 8)), note('E', 5, 8)), '1-2');
  expect(c.ornaments).toEqual([
    { from: 4, to: 4, midi: [72] },
    { from: 4, to: 4, midi: [74] },
  ]);
});

describe('tempo and dynamics', () => {
  test('are printed, and listed with the moment from which they hold', () => {
    const c = build('1-4', { tempo: '1 Adagio q=60; 3 Presto h.=80', dynamics: '1 p; 4 ff' });
    expect(c.tempo).toEqual([{ onset: 0, beat: 1, bpm: 60 }, { onset: 8, beat: 3, bpm: 80 }]);
    expect([...c.mei.matchAll(/<tempo.*?<\/tempo>/g)].map(([t]) => t.replace(/<.*?>/g, ''))).toEqual(['Adagio \uECA5 = 60', 'Presto \uECA3\uECB7 = 80']);
    expect(c.dynamics).toEqual([[0, 2], [12, 2], [12, 6]]);
    expect([...c.mei.matchAll(/<dynam [^>]*>(\w+)</g)].map((m) => m[1])).toEqual(['p', 'ff']);
  });

  test('grow from one level to the next along a hairpin', () => {
    expect(build('1-4', { dynamics: '1 p; 2 < 3; 3 f' }).dynamics).toEqual([[0, 2], [4, 2], [8, 5]]);
    // One that leads to no other mark is worth a single level.
    expect(build('1-4', { dynamics: '1 mf; 2@2 > 3' }).dynamics).toEqual([[0, 4], [6, 4], [8, 3]]);
  });

  test('end a hairpin at the bar line, not at the first note after it', () => {
    expect(build('1-4', { dynamics: '1 p; 2 < 3; 3 f' }).mei).toMatch(/<hairpin [^>]*tstamp="1"[^>]*tstamp2="0m\+5"/);
  });

  test('stand between the staves of two hands and under a single one', () => {
    expect(build('1').mei).toMatch(/<dynam staff="1 2" [^>]*place="between"/);
    expect(make(stave(note('C', 5, 8)), '1').mei).toMatch(/<dynam staff="1" [^>]*place="below"/);
  });

  test('that look wrong are refused', () => {
    expect(() => build('1-4', { tempo: 'Allegro' })).toThrow('A tempo looks like "Allegro q=132", not "Allegro"');
    expect(() => build('1-4', { dynamics: '1 loud' })).toThrow('Dynamics look like "1 p; 5 < 7", not "1 loud"');
    expect(() => build('2-4', { dynamics: '1 p' })).toThrow('There is no place "1" in bars 2-4');
  });
});

test('bar lines count from the first note, also when that comes after a rest', () => {
  expect(build('1-4').bars).toEqual([0, 4, 8, 12, 16]);
  const late = make(stave(rest(2) + note('E', 5, 2) + note('F', 5, 4), note('G', 5, 8)), '1-2', { dynamics: '1 p; 2 f' });
  expect(late.bars).toEqual([-1, 3, 7]);
  expect(late.tempo[0]!.onset).toBe(0);
  expect(late.dynamics).toEqual([[0, 2], [3, 2], [3, 5]]);
});

describe('what each hand strikes', () => {
  test('is listed beat by beat, without what is only held', () => {
    const { key, steps } = build('1-4');
    expect(key).toBe(2);
    expect(steps).toBe('D5/D3 F#5/D3+F#3 A5/A2 /E3 G5/ D5/ D6/D2');
  });

  test('has a comma between notes in the same beat', () => {
    expect(make(stave(note('C', 5, 1) + note('D', 5, 1) + note('E', 5, 2) + rest(4)), '1').steps).toBe('C5/,D5/ E5/');
  });

  test('names notes as they are spelled', () => {
    expect(make(stave(note('C', 5, 4, { alter: -1 }) + note('B', 4, 4, { alter: 1 })), '1').steps).toBe('Cb5/ B#4/');
  });

  test('has no key when that changes on the way', () => {
    const change = '<attributes><key><fifths>-3</fifths></key></attributes>';
    expect(make(stave(note('C', 5, 8), change + note('C', 5, 8)), '1-2').key).toBeNull();
  });
});
