// Turns public domain MusicXML files into the excerpts the app ships.
//
//   node tools/build-excerpts.mjs <folder of scores> [--list tools/excerpts.json] [--out src/excerpts] [--phrases src/phrases]
//
// The list says which bars to take from which file, and which tempo and dynamics to print. Whatever else a player isn't
// marked on (fingering, pedalling, pauses, other text) is stripped, and so are the tempo and dynamics of the file itself:
// few files have both, and those that do don't agree on how to write them.
//
// It also writes down, for each level, what the hands strike one moment after another. Speed mode cuts its phrases from that.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { strFromU8, unzipSync } from 'fflate';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';

const REMOVE = ['lyric', 'harmony', 'print', 'defaults', 'credit', 'direction', 'sound', 'technical', 'fermata', 'breath-mark', 'caesura', 'soft-accent', 'non-arpeggiate', 'figured-bass', 'part-name', 'part-abbreviation', 'part-name-display', 'part-abbreviation-display', 'display-step', 'display-octave'];
const all = (node, tag) => Array.from(node.getElementsByTagName(tag));
const child = (node, tag) => Array.from(node.childNodes).find((n) => n.nodeName === tag);

export function readScore(path) {
  const bytes = readFileSync(path);
  if (!path.endsWith('.mxl')) return bytes.toString('utf8');
  const files = unzipSync(new Uint8Array(bytes));
  const container = files['META-INF/container.xml'];
  const root = container && /full-path="([^"]+)"/.exec(strFromU8(container))?.[1];
  const name = root && files[root] ? root : Object.keys(files).find((f) => /\.(xml|musicxml)$/.test(f) && !f.startsWith('META-INF'));
  return strFromU8(files[name]);
}

/** The bars that "1-8, 10-23" stands for, one by one. */
function barsOf(bars) {
  return String(bars).split(',').flatMap((range) => {
    const [from, to = from] = range.split('-').map(Number);
    if (!(from >= 1 && to >= from)) throw new Error(`Bars must look like "1-8, 10-23", not "${bars}"`);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

/**
 * Keep only `bars`, such as "1-8, 10-23", counted from 1 with any pickup bar as the first. They come out in the order
 * listed, so a passage can close with its second ending.
 *
 * `lastBeats` keeps only that many quarter notes of the last bar, for one that already leads into the next section.
 * `time`, such as "3/4", is for a file that has no time signature.
 * `fix` corrects slips in the transcription: "9 F3 F#3" turns every F3 in bar 9 into an F sharp, "1 G5 F5+G5" adds the F
 * that was left out of the chord in bar 1, and "16@3/2 G2 A2" changes only the G that starts one and a half quarter notes
 * into bar 16. "2@7/2 rest -" takes out a rest that would sit on top of another voice's notes.
 */
export function crop(xml, bars, { lastBeats, time, fix = [] } = {}) {
  const wanted = barsOf(bars);
  const doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');
  for (const tag of REMOVE) {
    for (const n of all(doc, tag)) {
      // An 8va line changes which notes the page shows, so it stays.
      if (tag === 'direction' && all(n, 'octave-shift').length) continue;
      n.parentNode?.removeChild(n);
    }
  }
  // Editors put their own additions in brackets, which looks like "leave this out" to someone reading at speed.
  for (const n of [...all(doc, 'notehead'), ...all(doc, 'accidental')]) for (const a of ['parentheses', 'bracket', 'cautionary', 'editorial']) n.removeAttribute(a);
  // Drawing something in white is a way to hide it. No other colour belongs on the page either.
  for (const n of all(doc, '*')) {
    if (n.nodeName === 'note' && /^#(FF)?FFFFFF$/i.test(n.getAttribute('color') ?? '')) n.setAttribute('print-object', 'no');
    n.removeAttribute('color');
  }
  const fixed = new Set();
  for (const part of all(doc, 'part')) {
    // The clefs, key and time signature that hold where each bar begins, and after the last one.
    const measures = Array.from(part.childNodes).filter((n) => n.nodeName === 'measure');
    const signs = [new Map()];
    if (time) {
      const sign = doc.createElement('time');
      ['beats', 'beat-type'].forEach((tag, i) => (sign.appendChild(doc.createElement(tag)).textContent = time.split('/')[i]));
      signs[0].set('time', sign);
    }
    for (const bar of measures) {
      const now = new Map(signs.at(-1));
      for (const a of all(bar, 'attributes')) for (const c of Array.from(a.childNodes)) if (c.nodeType === 1) now.set(nameOf(c), c);
      signs.push(now);
      part.removeChild(bar);
    }
    for (const f of fix) {
      const [, n, at, was, now] = /^(\d+)(?:@(\S+))? (\S+) (\S+)$/.exec(f) ?? [];
      if (!n) throw new Error(`A correction looks like "9 F3 F#3", not "${f}"`);
      const [before, upto] = [signs[n - 1], signs[n]].map((s) => (tag) => [...(s ?? [])].find(([k]) => k.startsWith(tag))?.[1]);
      const given = { divisions: Number(before('divisions')?.textContent ?? 0), fifths: Number(all(upto('key') ?? doc, 'fifths')[0]?.textContent ?? 0) };
      if (measures[n - 1] && correct(doc, measures[n - 1], given, at, was, now)) fixed.add(f);
    }
    let after = new Map();
    const kept = wanted.map((n) => {
      const bar = measures[n - 1];
      if (!bar) throw new Error(`The score has no bar ${n}`);
      inherit(doc, bar, [...signs[n - 1]].filter(([k, c]) => after.get(k) !== c));
      after = signs[n];
      return part.appendChild(bar);
    });
    // Everything is played once, so repeat signs and the brackets over first and second endings go. The only double line
    // is the one at the end, which finish() draws.
    for (const line of all(part, 'barline')) line.parentNode.removeChild(line);
    const divisions = wanted.map((n) => Number(signs[n].get('divisions').textContent));
    kept.forEach((bar, i) => straighten(bar, divisions[i]));
    kept.forEach(single);
    if (lastBeats) shorten(kept.at(-1), lastBeats * divisions.at(-1));
    kept.forEach((bar, i) => unhide(bar, divisions[i]));
    settle(kept, divisions);
    kept.forEach((bar, i) => bar.setAttribute('number', String(kept[0].getAttribute('implicit') === 'yes' ? i : i + 1)));
    finish(doc, part, kept.at(-1));
  }
  const missed = fix.find((f) => !fixed.has(f));
  if (missed) throw new Error(`Found nothing to correct for "${missed}"`);
  return new XMLSerializer().serializeToString(doc);
}

const ALTER = { '': 0, '#': 1, b: -1, '##': 2, bb: -2 };
const SIGN = { 0: 'natural', 1: 'sharp', '-1': 'flat', 2: 'double-sharp', '-2': 'flat-flat' };

function correct(doc, bar, { divisions, fifths }, at, was, now) {
  const [up, down = 1] = (at ?? '').split('/').map(Number);
  const here = ({ start }) => !at || Math.abs(start - up / down) < 0.01;
  if (`${was} ${now}` === 'rest -') {
    const rests = timed(bar, divisions).filter((n) => child(n.note, 'rest') && here(n));
    rests.forEach(({ note }) => silence(note));
    return rests.length > 0;
  }
  const [from, ...to] = [was, ...now.split('+')].map((name) => {
    const [, step, sign, octave] = /^([A-G])(##|#|bb|b|)(\d)$/.exec(name) ?? [];
    if (!step) throw new Error(`"${name}" is not a note, such as F#3`);
    return { step, alter: ALTER[sign], octave };
  });
  const element = (tag, text) => doc.createElement(tag).appendChild(doc.createTextNode(text)).parentNode;
  let changed = false;
  const put = (note, { step, alter, octave }) => {
    const pitch = child(note, 'pitch');
    for (const c of Array.from(pitch.childNodes)) pitch.removeChild(c);
    pitch.appendChild(element('step', step));
    if (alter) pitch.appendChild(element('alter', String(alter)));
    pitch.appendChild(element('octave', octave));
    const old = child(note, 'accidental');
    if (old) note.removeChild(old);
    changed = true;
  };
  const is = (note, { step, alter, octave }) =>
    child(note, 'pitch') && all(note, 'step')[0].textContent === step && Number(all(note, 'alter')[0]?.textContent ?? 0) === alter && all(note, 'octave')[0].textContent === octave;

  // A sign holds for the rest of the bar, so other notes on the lines that change may need one now, or no longer need it.
  const unlike = () => {
    const out = new Set();
    const notes = timed(bar, divisions).sort((a, b) => a.start - b.start).map(({ note }) => note);
    for (const { step, octave } of [from, ...to]) {
      const holds = {};
      const inKey = fifths > 0 ? Number('FCGDAEB'.indexOf(step) < fifths) : -Number('BEADGCF'.indexOf(step) < -fifths);
      for (const note of notes) {
        const alter = Number(all(note, 'alter')[0]?.textContent ?? 0);
        // A tie carries a sign over the bar line, but only for the note it holds.
        if (!is(note, { step, alter, octave }) || all(note, 'tie').some((tie) => tie.getAttribute('type') === 'stop')) continue;
        const staff = child(note, 'staff')?.textContent ?? '1';
        if (alter !== (holds[staff] ?? inKey)) out.add(note);
        holds[staff] = alter;
      }
    }
    return out;
  };

  const before = unlike();
  for (const { note, start } of timed(bar, divisions)) {
    if (!is(note, from) || !here({ start })) continue;
    for (const extra of to.slice(1)) {
      const copy = bar.insertBefore(note.cloneNode(true), note.nextSibling);
      if (!child(copy, 'chord')) copy.insertBefore(doc.createElement('chord'), copy.firstChild);
      put(copy, extra);
    }
    put(note, to[0]);
  }
  const after = unlike();
  for (const note of before) if (!after.has(note) && child(note, 'accidental')) note.removeChild(child(note, 'accidental'));
  for (const note of after) {
    if (child(note, 'accidental')) continue;
    const next = ['time-modification', 'stem', 'notehead', 'staff', 'beam', 'notations'].map((tag) => child(note, tag)).find(Boolean) ?? null;
    note.insertBefore(element('accidental', SIGN[Number(all(note, 'alter')[0]?.textContent ?? 0)]), next);
  }
  return changed;
}

/** Every note of a bar with the time at which it starts, in quarter notes from the bar line. Or every group of signs. */
function timed(bar, divisions, tag = 'note') {
  const out = [];
  let now = 0;
  let start = 0;
  for (const n of Array.from(bar.childNodes)) {
    if (n.nodeName === 'attributes') divisions = Number(child(n, 'divisions')?.textContent ?? divisions);
    const lasts = Number(child(n, 'duration')?.textContent ?? 0) / divisions;
    if (n.nodeName === 'backup') now -= lasts;
    if (n.nodeName === 'forward') now += lasts;
    if (n.nodeName !== 'note' && n.nodeName !== tag) continue;
    if (!child(n, 'chord')) {
      start = now;
      now += lasts;
    }
    if (n.nodeName === tag) out.push({ note: n, start });
  }
  return out;
}

/** Lengths rounded in a tuplet can leave a sliver of a gap, or the next voice starting a hair off the bar line. */
function straighten(bar, divisions) {
  let now = 0;
  for (const n of Array.from(bar.childNodes)) {
    const lasts = child(n, 'duration');
    if (!lasts || child(n, 'chord')) continue;
    if (n.nodeName === 'forward' && Number(lasts.textContent) < divisions / 24) {
      bar.removeChild(n);
      continue;
    }
    const next = now + Number(lasts.textContent) * (n.nodeName === 'backup' ? -1 : 1);
    if (n.nodeName === 'backup' && next && Math.abs(next) < divisions / 24) {
      lasts.textContent = String(now);
      now = 0;
    } else now = next;
  }
}

/** Some chords name the same note twice. Once is enough. */
function single(bar) {
  let names = new Set();
  for (const note of all(bar, 'note')) {
    if (!child(note, 'chord')) names = new Set();
    const name = ['step', 'alter', 'octave'].map((tag) => all(note, tag)[0]?.textContent ?? '0').join(' ');
    if (child(note, 'chord') && names.has(name)) bar.removeChild(note);
    names.add(name);
  }
}

/**
 * Take out hidden notes: the ones that a trill stands for, say. They are there for playback, and nobody can read them.
 * One under a beam may instead share the head of the same note in another voice. Its stem and beam are to be seen then.
 */
function unhide(bar, divisions) {
  const place = ({ note, start }) => [Math.round(start * 960), ...['step', 'alter', 'octave'].map((t) => all(note, t)[0]?.textContent ?? '0')].join(' ');
  const isHidden = (note) => note.getAttribute('print-object') === 'no';
  const notes = timed(bar, divisions).filter(({ note }) => child(note, 'pitch'));
  const seen = new Set(notes.filter(({ note }) => !isHidden(note) && !child(note, 'grace')).map(place));
  const beams = beamed(bar);
  const [shared, idle] = [[], []];
  for (const n of notes) if (isHidden(n.note)) (seen.has(place(n)) && beams.find((b) => b.includes(n.note))?.some((x) => !isHidden(x)) ? shared : idle).push(n.note);
  for (const note of shared) {
    note.removeAttribute('print-object');
    const before = ['notehead-text', 'staff', 'beam', 'notations'].map((t) => child(note, t)).find(Boolean) ?? null;
    (child(note, 'notehead') ?? note.insertBefore(bar.ownerDocument.createElement('notehead'), before)).textContent = 'none';
  }
  for (const note of idle) {
    let next = note.nextSibling;
    while (next && next.nodeType !== 1) next = next.nextSibling;
    const joined = next?.nodeName === 'note' && child(next, 'chord');
    if (!child(note, 'chord') && joined) next.removeChild(joined);
    else if (!child(note, 'chord') && child(note, 'duration')) {
      silence(note);
      continue;
    }
    bar.removeChild(note);
  }
  mend(bar, beams);
}

/** Turn a note into a rest that nobody sees, so that what follows in its voice, and in its tuplet, stays in time. */
function silence(note) {
  const KEEP = ['rest', 'duration', 'voice', 'type', 'dot', 'time-modification', 'staff', 'notations'];
  if (!child(note, 'rest')) note.insertBefore(note.ownerDocument.createElement('rest'), note.firstChild);
  for (const c of Array.from(note.childNodes)) if (!KEEP.includes(c.nodeName)) note.removeChild(c);
  for (const n of all(note, 'notations')) for (const c of Array.from(n.childNodes)) if (c.nodeName !== 'tuplet') n.removeChild(c);
  note.setAttribute('print-object', 'no');
}

const mainBeam = (note) => Array.from(note.childNodes).find((n) => n.nodeName === 'beam' && (n.getAttribute('number') ?? '1') === '1');

/** The notes under each beam of a bar, without the other notes of their chords. */
function beamed(bar) {
  const beams = [];
  const open = new Map();
  for (const note of all(bar, 'note')) {
    const voice = child(note, 'voice')?.textContent;
    const type = mainBeam(note)?.textContent;
    if (child(note, 'chord') || !type) continue;
    if (type === 'begin' || !open.has(voice)) beams.push(open.set(voice, []).get(voice));
    open.get(voice).push(note);
    if (type === 'end') open.delete(voice);
  }
  return beams;
}

/** A beam that has lost an end starts or stops at the next note. One note alone needs none. */
function mend(bar, beams) {
  for (const beam of beams) {
    const left = beam.filter((note) => note.parentNode === bar && child(note, 'pitch'));
    if (left.length === beam.length || !left.length) continue;
    mainBeam(left[0]).textContent = 'begin';
    mainBeam(left.at(-1)).textContent = 'end';
    if (left.length === 1) for (const b of all(left[0], 'beam')) left[0].removeChild(b);
  }
}

/** Take out clefs, keys and time signatures that say nothing: repeated ones, and ones with no note left to apply to. */
function settle(bars, divisions) {
  const MEANING = ['sign', 'line', 'clef-octave-change', 'fifths', 'beats', 'beat-type'];
  const inForce = new Map();
  bars.forEach((bar, i) => {
    const notes = timed(bar, divisions[i]).filter(({ note }) => child(note, 'pitch'));
    for (const { note: group, start } of timed(bar, divisions[i], 'attributes')) {
      for (const sign of Array.from(group.childNodes).filter((n) => ['clef', 'key', 'time'].includes(n.nodeName))) {
        const says = MEANING.map((tag) => all(sign, tag)[0]?.textContent.trim() ?? '').join(' ');
        const staff = sign.nodeName === 'clef' && sign.getAttribute('number');
        const holds = inForce.get(nameOf(sign));
        const idle = bar === bars.at(-1) && !notes.some((n) => n.start > start - 0.01 && (!staff || (child(n.note, 'staff')?.textContent ?? '1') === staff));
        if (holds && (holds.says === says || idle)) {
          group.removeChild(sign);
          continue;
        }
        // One that comes before the first note takes the place of the sign it changes.
        if (holds && bar === bars[0] && start === 0) holds.sign.parentNode.replaceChild(sign, holds.sign);
        inForce.set(nameOf(sign), { says, sign });
      }
    }
  });
}

/** Cut a bar off after `limit` divisions. */
function shorten(bar, limit) {
  const beams = beamed(bar);
  let was = 0;
  let is = 0;
  for (const n of Array.from(bar.childNodes)) {
    const lasts = Number(child(n, 'duration')?.textContent ?? 0);
    if (n.nodeName === 'backup') {
      was -= lasts;
      child(n, 'duration').textContent = String(is - was);
      is = was;
    } else if (n.nodeName === 'note' || n.nodeName === 'forward') {
      const alone = !child(n, 'chord');
      if ((alone ? was : was - lasts) >= limit) bar.removeChild(n);
      else if (alone) is += lasts;
      if (alone) was += lasts;
    }
  }
  mend(bar, beams);
  // Of a voice that comes in later only its rests are left. The staff needs them if they are all it has.
  const voices = Map.groupBy(all(bar, 'note'), (n) => ['staff', 'voice'].map((tag) => child(n, tag)?.textContent ?? '1').join(' '));
  const sounding = [...voices].filter(([, notes]) => notes.some((n) => child(n, 'pitch'))).map(([name]) => name.split(' ')[0]);
  for (const [name, notes] of voices) {
    if (!sounding.includes(name.split(' ')[0]) || notes.some((n) => child(n, 'pitch'))) continue;
    notes.forEach(silence);
  }
}

/** Close the last bar with a double line, and drop slurs and ties whose other end was cut off. */
function finish(doc, part, last) {
  const line = doc.createElement('barline');
  line.setAttribute('location', 'right');
  line.appendChild(doc.createElement('bar-style')).appendChild(doc.createTextNode('light-light'));
  last.appendChild(line);

  const open = new Map();
  for (const slur of all(part, 'slur')) {
    // Editors dash the slurs they have added. That is of no use to someone reading at speed.
    slur.removeAttribute('line-type');
    const k = slur.getAttribute('number') ?? '1';
    const type = slur.getAttribute('type');
    if (type === 'start') {
      open.get(k)?.parentNode.removeChild(open.get(k));
      open.set(k, slur);
    } else if (type === 'stop' && !open.delete(k)) slur.parentNode.removeChild(slur);
  }
  for (const slur of open.values()) slur.parentNode.removeChild(slur);
}

const nameOf = (attribute) => attribute.nodeName + (attribute.getAttribute('number') ?? '');

/** Write signs from earlier in the score at the start of a bar, except where it has its own. */
function inherit(doc, bar, signs) {
  if (!signs.length) return;
  const children = Array.from(bar.childNodes).filter((n) => n.nodeType === 1);
  const music = children.findIndex((n) => ['note', 'forward', 'backup'].includes(n.nodeName));
  // Its own may come after other things, such as a repeat sign.
  const opening = children.slice(0, music < 0 ? children.length : music).filter((n) => n.nodeName === 'attributes');
  const own = opening.flatMap((a) => Array.from(a.childNodes)).filter((n) => n.nodeType === 1);
  const has = new Set(own.map(nameOf));
  const order = ['divisions', 'key', 'time', 'staves', 'part-symbol', 'instruments', 'clef', 'staff-details', 'transpose'];
  const merged = [...signs.filter(([k]) => !has.has(k)).map(([, c]) => c.cloneNode(true)), ...own];
  const attributes = bar.insertBefore(doc.createElement('attributes'), bar.firstChild);
  for (const c of merged.sort((a, b) => order.indexOf(a.nodeName) - order.indexOf(b.nodeName))) attributes.appendChild(c);
  for (const a of opening) bar.removeChild(a);
}

const id = (n) => n.getAttribute('xml:id');
const isGrace = (n) => n.nodeName === 'graceGrp' || Boolean(n.getAttribute('grace'));

/**
 * When the note comes that each grace note leads to: the next one in its voice. The turn at the end of a trill, say, may
 * have nothing after it in its own bar, and leads to the next.
 */
function graceNotes(doc, onsets) {
  const leads = new Map();
  let next = Math.max(...onsets.values());
  for (const bar of all(doc, 'measure').reverse()) {
    const first = Math.min(next, ...all(bar, 'note').map((n) => onsets.get(id(n)) ?? next));
    for (const layer of all(bar, 'layer')) {
      let at = next;
      for (const note of all(layer, 'note').reverse()) {
        if (onsets.has(id(note))) at = onsets.get(id(note));
        else leads.set(id(note), at);
      }
    }
    next = first;
  }
  return leads;
}

/**
 * Print the notes under an 8va line an octave away from where they sound, and no others. The engraver goes by the order in
 * which the file lists them, which goes wrong when a stave has two voices. It also drops a line whose end was cut off.
 */
function octaveLines(doc, onsets, ends, leads) {
  const lines = all(doc, 'octave');
  const notes = [];
  for (const layer of all(doc, 'layer')) {
    let graces = 0;
    for (const note of all(layer, 'note').reverse()) {
      const chord = note.parentNode.nodeName === 'chord' ? note.parentNode : note;
      const staff = note.getAttribute('staff') || chord.getAttribute('staff') || layer.parentNode.getAttribute('n');
      graces = leads.has(id(note)) ? graces + 1 : 0;
      // Grace notes come a moment before the note they lead to.
      const start = onsets.get(id(note)) ?? leads.get(id(note)) - 0.001 * graces;
      notes.push({ note, staff, start, end: ends.get(id(note)) ?? start, ids: [id(note), id(chord)] });
    }
  }
  const shifted = new Set(notes.filter(({ note }) => note.hasAttribute('oct.ges')));
  for (const { note } of shifted) {
    note.setAttribute('oct', note.getAttribute('oct.ges'));
    note.removeAttribute('oct.ges');
  }
  for (const line of lines) {
    const [from, to] = ['startid', 'endid'].map((a) => notes.find((n) => n.ids.includes(line.getAttribute(a)?.slice(1))));
    // One that would begin after the last note is left pointing at a note that has nothing to do with it.
    if (!shifted.has(from)) {
      line.parentNode.removeChild(line);
      continue;
    }
    const under = notes.filter((n) => n.staff === from.staff && n.start >= from.start && (!to || n.start <= to.start || n.start < to.end - 0.001));
    const octaves = ({ 8: 1, 15: 2, 22: 3 })[line.getAttribute('dis')] * (line.getAttribute('dis.place') === 'below' ? -1 : 1);
    for (const { note } of under) {
      note.setAttribute('oct.ges', note.getAttribute('oct'));
      note.setAttribute('oct', String(note.getAttribute('oct') - octaves));
    }
    const last = under.reduce((a, b) => (b.start > a.start ? b : a));
    line.setAttribute('endid', `#${last.ids.at(-1)}`);
    line.removeAttribute('tstamp2');
  }
}

/**
 * Put the voices on a stave in order of height, because the engraver hangs rests above the first and below the last. When
 * two voices share a range, the one with its stems up counts as the higher.
 */
function sortVoices(doc) {
  const measure = (layer) => {
    const notes = all(layer, 'note').map((n) => Number(n.getAttribute('oct')) * 7 + 'cdefgab'.indexOf(n.getAttribute('pname')));
    const stems = [...all(layer, 'note'), ...all(layer, 'chord')].map((n) => ({ up: 1, down: -1 })[n.getAttribute('stem.dir')] ?? 0);
    const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
    return { layer, mean, low: Math.min(...notes), high: Math.max(...notes), stems: Math.sign(stems.reduce((a, b) => a + b, 0)) };
  };
  const close = (a, b) => Math.abs(b.mean - a.mean) < 4 || (a.low <= b.high && b.low <= a.high);
  for (const staff of all(doc, 'staff')) {
    const layers = Array.from(staff.childNodes).filter((n) => n.nodeName === 'layer').map(measure);
    if (layers.length < 2) continue;
    const [playing, silent] = [layers.filter((l) => l.mean), layers.filter((l) => !l.mean)];
    playing.sort((a, b) => (close(a, b) && b.stems - a.stems) || b.mean - a.mean);
    [...playing, ...silent].forEach(({ layer }, i) => staff.appendChild(layer).setAttribute('n', String(i + 1)));
  }
}

/**
 * Show a change of clef where it takes effect. The engraver draws the sign in one voice of a stave and keeps hidden copies
 * in the others. If that voice falls silent before the change, the sign comes too early for the others, and if it holds a
 * note over the change, too late. So the voice that gets to the change at the right moment shows it instead.
 */
function showClefs(doc) {
  for (const staff of all(doc, 'staff')) {
    for (const sign of all(staff, 'clef').filter((c) => c.hasAttribute('shape'))) {
      const copies = all(staff, 'clef').filter((c) => c.getAttribute('sameas') === `#${id(sign)}`);
      const places = [sign, ...copies].map((clef) => {
        let layer = clef;
        while (layer.nodeName !== 'layer') layer = layer.parentNode;
        const music = all(layer, '*').filter((n) => n === clef || (['note', 'chord', 'rest', 'space'].includes(n.nodeName) && n.parentNode.nodeName !== 'chord' && !isGrace(n) && !isGrace(n.parentNode)));
        const before = music.slice(0, music.indexOf(clef));
        return { clef, at: before.reduce((sum, n) => sum + Number(n.getAttribute('dur.ppq')), 0), leads: before.length < music.length - 1 };
      });
      // Where more music follows, the change comes right before it. Otherwise it comes when the longest voice is through.
      const [first] = places.filter((p) => p.leads).sort((a, b) => a.at - b.at);
      const { clef } = first ?? places.reduce((a, b) => (b.at > a.at ? b : a));
      if (clef === sign) continue;
      const gap = sign.parentNode.insertBefore(doc.createElement('clef'), sign);
      clef.parentNode.replaceChild(sign, clef);
      gap.parentNode.replaceChild(clef, gap);
    }
  }
}

/** Leave out the rests of a voice that is silent for a whole bar while another plays, and any rests among three voices. */
function thinRests(doc) {
  for (const staff of all(doc, 'staff')) {
    const layers = Array.from(staff.childNodes).filter((n) => n.nodeName === 'layer');
    const silent = layers.filter((layer) => !all(layer, 'note').length);
    const crowded = silent.length === layers.length ? layers.slice(1) : layers.length > 2 ? layers : silent;
    for (const rest of crowded.flatMap((layer) => [...all(layer, 'rest'), ...all(layer, 'mRest')])) {
      const space = doc.createElement(rest.nodeName === 'rest' ? 'space' : 'mSpace');
      for (const a of ['dur', 'dots', 'dur.ppq']) if (rest.hasAttribute(a)) space.setAttribute(a, rest.getAttribute(a));
      rest.parentNode.replaceChild(space, rest);
    }
  }
}

/** Two staves get a brace and bar lines that run through, whether the file calls them one part or two. */
function joinStaves(doc) {
  const group = all(doc, 'staffGrp')[0];
  const staves = all(group, 'staffDef');
  if (staves.length < 2) return;
  for (const c of Array.from(group.childNodes)) group.removeChild(c);
  group.setAttribute('bar.thru', 'true');
  group.appendChild(doc.createElement('grpSym')).setAttribute('symbol', 'brace');
  for (const staff of staves) group.appendChild(staff);
}

/** Length in quarter notes, and the sign that goes in front of the metronome number. */
const BEATS = { w: [4, '\uECA2'], h: [2, '\uECA3'], q: [1, '\uECA5'], e: [1 / 2, '\uECA7'], s: [1 / 4, '\uECA9'] };
const DOT = '\uECB7';
const DYNAMICS = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];

/**
 * Reads the tempo and dynamics of an excerpt. Bars are numbered as in the file, like everywhere in the list, and "16@3/2"
 * is one and a half quarter notes into bar 16.
 *
 * `tempo` is "Allegro q=132", with w, h, q, e or s for the beat and a dot after it if it is dotted. If it changes on the
 * way, "1 Adagio q=60; 4 Presto h.=80". In `dynamics`, "1 p; 5 < 7; 7 f" is p from bar 1, a crescendo from the start of
 * bar 5 to the start of bar 7, and f from there.
 */
export function readMarks(bars, tempo, dynamics) {
  const wanted = barsOf(bars);
  const place = (text) => {
    const [bar, at = '0'] = text.split('@');
    const [up, down = 1] = at.split('/').map(Number);
    if (!wanted.includes(Number(bar)) || !(up / down >= 0)) throw new Error(`There is no place "${text}" in bars ${bars}`);
    return { bar: wanted.indexOf(Number(bar)), beats: up / down };
  };
  return {
    tempo: tempo.split('; ').map((mark) => {
      const [, at, words, unit, dot, bpm] = /^(?:(\d\S*) )?(\D.*) ([whqes])(\.?)=(\d+)$/.exec(mark) ?? [];
      if (!words) throw new Error(`A tempo looks like "Allegro q=132", not "${mark}"`);
      const [length, sign] = BEATS[unit];
      return { ...place(at ?? String(wanted[0])), words, sign: sign + (dot && DOT), beat: length * (dot ? 1.5 : 1), bpm: Number(bpm) };
    }),
    dynamics: dynamics.split('; ').map((mark) => {
      const [, at, grows, to, name] = /^(\S+) (?:([<>]) (\S+)|([pmf]+))$/.exec(mark) ?? [];
      if (!at || (name && !DYNAMICS.includes(name))) throw new Error(`Dynamics look like "1 p; 5 < 7", not "${mark}"`);
      return name ? { ...place(at), name, level: DYNAMICS.indexOf(name) } : { ...place(at), grows: grows === '<' ? 1 : -1, to: place(to) };
    }),
  };
}

/**
 * Prints tempo and dynamics. Returns what they ask for: each tempo with the moment from which it holds, and the loudness
 * as a line through the points returned, in steps from ppp at 0 to fff at 7. `starts` says when each bar begins.
 */
function print(doc, { tempo, dynamics }, starts, end) {
  const measures = all(doc, 'measure');
  const units = [];
  let unit = 4;
  for (const n of all(doc, '*')) {
    unit = Number(n.getAttribute(n.nodeName === 'meterSig' ? 'unit' : 'meter.unit')) || unit;
    if (n.nodeName === 'measure') units.push(unit);
  }
  const onset = ({ bar, beats }) => starts[bar] + beats;
  const count = ({ bar, beats }) => String(1 + (beats * units[bar]) / 4);
  const add = (name, at, attributes, text = '') => {
    const mark = measures[at.bar].appendChild(doc.createElement(name));
    for (const [k, v] of Object.entries({ staff: '1', tstamp: count(at), ...attributes })) mark.setAttribute(k, v);
    if (text) mark.appendChild(doc.createTextNode(text));
    return mark;
  };

  for (const { words, sign, bpm, ...at } of tempo) {
    const mark = add('tempo', at, { place: 'above' }, `${words} `);
    const number = mark.appendChild(doc.createElement('rend'));
    number.setAttribute('fontweight', 'normal');
    const note = number.appendChild(doc.createElement('rend'));
    note.setAttribute('glyph.auth', 'smufl');
    note.setAttribute('fontfam', 'smufl');
    note.appendChild(doc.createTextNode(sign));
    number.appendChild(doc.createTextNode(` = ${bpm}`));
  }

  const staves = all(doc, 'staffDef').length > 1 ? { staff: '1 2', place: 'between' } : { place: 'below' };
  const line = [];
  let level = dynamics[0].level;
  for (const mark of dynamics) {
    line.push([onset(mark), level]);
    if (mark.name) {
      add('dynam', mark, staves, mark.name);
      line.push([onset(mark), (level = mark.level)]);
      continue;
    }
    // One that lasts until a bar line stops there, and not at the first note after it, which may be on the next line.
    const { bar, beats } = mark.to;
    const to = beats ? mark.to : { bar: bar - 1, beats: starts[bar] - starts[bar - 1] };
    add('hairpin', mark, { ...staves, form: mark.grows > 0 ? 'cres' : 'dim', tstamp2: `${to.bar - mark.bar}m+${count(to)}` });
    const goal = dynamics.find((d) => d.name && d.bar === bar && d.beats === beats)?.level;
    level = Math.sign(goal - level) === mark.grows ? goal : level + mark.grows;
    line.push([Math.min(end, onset(mark.to)), level]);
  }
  return { tempo: tempo.map(({ beat, bpm, ...at }) => ({ onset: onset(at), beat, bpm })), dynamics: line.filter(([x, y], i) => i === 0 || x !== line[i - 1][0] || y !== line[i - 1][1]) };
}

/** The key signature as a count of sharps, or of flats below zero. Null if it changes on the way. */
function keyOf(doc) {
  const signs = new Set(all(doc, 'keySig').map((k) => k.getAttribute('sig')));
  const [, count, kind] = /^(\d)([sf]?)$/.exec([...signs][0]) ?? [];
  return signs.size === 1 ? Number(count) * (kind === 'f' ? -1 : 1) : null;
}

/**
 * What each hand strikes, moment by moment, for Speed mode to cut its phrases from. "C5/C3+E3,D5/ E5/G3" is a C over a C
 * and an E, then a D alone, and on the next beat an E over a G. Notes are named as they are spelled, and as they sound.
 */
function stepsOf(doc, notes, bars) {
  const [meter] = all(doc, 'meterSig');
  const [count, unit] = ['count', 'unit'].map((a) => Number(meter?.getAttribute(a)) || 4);
  const beat = (4 / unit) * (unit === 8 && count % 3 === 0 ? 3 : 1);
  const about = new Map(all(doc, 'note').map((n) => {
    const chord = n.parentNode.nodeName === 'chord' ? n.parentNode : n;
    let staff = chord;
    while (staff.nodeName !== 'staff') staff = staff.parentNode;
    return [id(n), { letter: n.getAttribute('pname').toUpperCase(), upper: (n.getAttribute('staff') || chord.getAttribute('staff') || staff.getAttribute('n')) === '1' }];
  }));
  const spell = ({ id, midi }) => {
    const { letter } = about.get(id);
    const from = midi - { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
    const octave = Math.round(from / 12);
    return letter + Object.keys(ALTER).find((sign) => ALTER[sign] === from - 12 * octave) + (octave - 1);
  };
  let out = '';
  for (const [onset, struck] of Map.groupBy(notes, (n) => n.onset)) {
    const bar = bars.findLastIndex((at) => at <= onset + 0.01);
    // A pickup bar is the end of a whole one.
    const into = (bar === 0 ? bars[1] - Math.ceil((bars[1] - onset) / beat) * beat : bars[bar]) - onset;
    const hands = [true, false].map((upper) => [...new Set(struck.filter((n) => about.get(n.id).upper === upper).map(spell))].join('+'));
    out += (out && (Math.abs(into / beat - Math.round(into / beat)) < 0.01 ? ' ' : ',')) + hands.join('/');
  }
  return out;
}

/**
 * Engrave once to give every note a lasting id, then list what has to be played and when. Times count in quarter notes
 * from the first note. `bars` holds those of the bar lines, up to the one at the end.
 */
export function convert(toolkit, xml, marks) {
  toolkit.resetOptions();
  toolkit.setOptions({ breaks: 'none', header: 'none', footer: 'none', xmlIdSeed: 1 });
  if (!toolkit.loadData(xml)) throw new Error('Verovio could not read the score');
  const doc = new DOMParser().parseFromString(toolkit.getMEI({ removeIds: false }), 'text/xml');
  // The engraver would let grace notes, and the rolling of a chord, push other notes off the beat, so count beats without.
  const plain = new DOMParser().parseFromString(new XMLSerializer().serializeToString(doc), 'text/xml');
  for (const n of all(plain, '*')) if (n.nodeName === 'arpeg' || isGrace(n)) n.parentNode?.removeChild(n);
  if (!toolkit.loadData(new XMLSerializer().serializeToString(plain))) throw new Error('Verovio could not read the score without its grace notes');
  const onsets = new Map();
  const ends = new Map();
  const starts = [];
  for (const step of toolkit.renderToTimemap({ includeMeasures: true })) {
    if (step.measureOn) starts.push(step.qstamp);
    for (const n of step.on ?? []) onsets.set(n, step.qstamp);
    for (const n of step.off ?? []) ends.set(n, step.qstamp);
  }

  const leads = graceNotes(doc, onsets);
  octaveLines(doc, onsets, ends, leads);
  sortVoices(doc);
  showClefs(doc);
  thinRests(doc);
  joinStaves(doc);
  for (const tag of ['trill', 'mordent', 'turn']) for (const sign of all(doc, tag)) sign.setAttribute('place', 'above');
  const end = Math.max(...ends.values());
  const asked = print(doc, marks, starts, end);
  // The page needs no header, no loudness for playback, and ids only on notes and on what a slur or a beam points to.
  const head = all(doc, 'meiHead')[0];
  for (const c of Array.from(head.childNodes)) head.removeChild(c);
  const everything = all(doc, '*');
  const named = new Set(everything.flatMap((n) => Array.from(n.attributes).flatMap((a) => a.value.split(/\s+/).filter((v) => v.startsWith('#')).map((v) => v.slice(1)))));
  for (const n of everything) {
    n.removeAttribute('vel');
    if (n.nodeName !== 'note' && !named.has(id(n))) n.removeAttribute('xml:id');
  }
  const mei = new XMLSerializer().serializeToString(doc).replace(/>\s+</g, '><');
  if (!toolkit.loadData(mei)) throw new Error('Verovio could not read back its own score');
  const pitchOf = (n) => toolkit.getMIDIValuesForElement(n).pitch;

  const barOf = new Map();
  all(doc, 'measure').forEach((m, i) => {
    for (const n of all(m, 'note')) barOf.set(id(n), m.getAttribute('n') ?? String(i + 1));
  });
  // A tied note is held, not struck again, so it goes with the note that began the tie.
  const heldFrom = new Map();
  for (const t of all(doc, 'tie')) {
    const [start, end] = ['startid', 'endid'].map((a) => t.getAttribute(a)?.slice(1));
    if (start && end) heldFrom.set(end, start);
  }
  const tied = new Map();
  for (const [end, start] of heldFrom) {
    let first = start;
    while (heldFrom.has(first)) first = heldFrom.get(first);
    tied.set(first, [...(tied.get(first) ?? []), end]);
  }
  const headless = new Set(all(doc, 'note').filter((n) => n.getAttribute('head.visible') === 'false').map(id));
  const notes = [];
  for (const [n, onset] of onsets) {
    if (heldFrom.has(n) || headless.has(n)) continue;
    const pitch = pitchOf(n);
    if (pitch) notes.push({ id: n, midi: pitch, onset: Math.round(onset * 960) / 960, bar: Number(barOf.get(n)) || 0, ...(tied.has(n) ? { tied: tied.get(n) } : {}) });
  }
  notes.sort((a, b) => a.onset - b.onset || a.midi - b.midi);
  const shift = notes[0]?.onset ?? 0;

  // Pitches that ornaments may add, with the stretch of music in which they may sound. A trill repeats its own note too.
  const ornaments = [];
  const NEAR = [-2, -1, 0, 1, 2];
  for (const tag of ['trill', 'mordent', 'turn']) {
    for (const o of all(doc, tag)) {
      const target = o.getAttribute('startid')?.slice(1);
      const n = notes.find((x) => x.id === target) ?? null;
      if (n) ornaments.push({ from: n.onset - shift, to: (ends.get(target) ?? n.onset + 1) - shift, midi: NEAR.map((d) => n.midi + d) });
    }
  }
  // Grace notes are ornaments here: they may be played, or not.
  for (const [grace, lead] of leads) {
    if (headless.has(grace)) continue;
    const { onset } = notes.find((n) => n.onset > lead - 0.001) ?? notes.at(-1);
    ornaments.push({ from: onset - shift, to: onset - shift, midi: [pitchOf(grace)] });
  }
  ornaments.sort((a, b) => a.from - b.from || a.midi[0] - b.midi[0]);
  const bars = [...starts, end].map((at) => at - shift);
  const tempo = asked.tempo.map((t) => ({ ...t, onset: Math.max(0, t.onset - shift) }));
  const dynamics = asked.dynamics.map(([at, level]) => [Math.max(0, at - shift), level]);
  for (const n of notes) n.onset -= shift;
  return { mei, bars, tempo, dynamics, notes, ornaments, steps: stepsOf(doc, notes, bars), key: keyOf(doc) };
}

if (process.argv[1]?.endsWith('build-excerpts.mjs')) {
  const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
  const folder = process.argv[2];
  const list = JSON.parse(readFileSync(option('--list', 'tools/excerpts.json'), 'utf8'));
  const [out, phrases] = [option('--out', 'src/excerpts'), option('--phrases', 'src/phrases')];
  const toolkit = new VerovioToolkit(await createVerovioModule());
  for (const folder of [out, phrases]) mkdirSync(folder, { recursive: true });
  const index = [];
  const hands = [];
  for (const { file, bars, lastBeats, time, fix, tempo, dynamics, ...about } of list) {
    const { mei, notes, steps, key, ...rest } = convert(toolkit, crop(readScore(join(folder, file)), bars, { lastBeats, time, fix }), readMarks(bars, tempo, dynamics));
    // Two voices sharing a key at the same moment are one key press.
    const keys = new Set(notes.map((n) => `${n.onset} ${n.midi}`)).size;
    const info = { ...about, keys };
    index.push(info);
    if (key != null) (hands[about.level] ??= []).push({ title: about.title, composer: about.composer, key, steps });
    writeFileSync(join(out, `${about.id}.json`), JSON.stringify({ ...info, ...rest, notes, mei }));
    const onsets = new Set(notes.map((n) => n.onset)).size;
    console.log(`${about.id.padEnd(28)} level ${String(about.level).padStart(2)} ${String(keys).padStart(4)} keys ${String(onsets).padStart(4)} onsets  ${basename(file)} bars ${bars}`);
  }
  writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  hands.forEach((pieces, level) => writeFileSync(join(phrases, `${level}.json`), JSON.stringify(pieces, null, 1)));
}
