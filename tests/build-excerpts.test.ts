import { beforeAll, describe, expect, test } from 'vitest';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import type { ScoreNote } from '../src/core/score.ts';
// @ts-expect-error A plain script without types.
import { convert, crop } from '../tools/build-excerpts.mjs';

interface Converted {
  mei: string;
  notes: ScoreNote[];
  ornaments: { from: number; to: number; midi: number[] }[];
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

let toolkit: VerovioToolkit;
beforeAll(async () => {
  toolkit = new VerovioToolkit(await createVerovioModule());
});
const build = (bars: string, more?: { lastBeats?: number; fix?: string[] }): Converted => convert(toolkit, crop(TIED, bars, more));
const played = (c: Converted) => c.notes.map((n) => [n.onset, n.midi]);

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
    expect(() => build('2', { fix: ['2 C2 D2'] })).toThrow('no C2 in bar 2');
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
    expect(played(convert(toolkit, crop(rolled, '1-4')))).toEqual(plain);
  });

  test('allows for the extra notes of trills and grace notes', () => {
    const { ornaments } = build('1-4');
    expect(ornaments).toContainEqual({ from: 10, to: 12, midi: [72, 73, 75, 76] });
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
