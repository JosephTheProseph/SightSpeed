// Turns public domain MusicXML files into the excerpts the app ships.
//
//   node tools/build-excerpts.mjs <folder of scores> [--list tools/excerpts.json] [--out src/excerpts]
//
// The list says which bars to take from which file. Everything that a speed test doesn't ask for (dynamics, fingering,
// pedalling, tempo and other text) is stripped, so the page shows notes, rhythm, slurs and articulation only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { strFromU8, unzipSync } from 'fflate';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';

const REMOVE = ['lyric', 'harmony', 'print', 'defaults', 'credit', 'direction', 'sound', 'technical', 'figured-bass', 'part-name', 'part-abbreviation', 'part-name-display', 'part-abbreviation-display', 'display-step', 'display-octave'];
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

/**
 * Keep only `bars`, such as "1-8, 10-23", counted from 1 with any pickup bar as the first. They come out in the order
 * listed, so a passage can close with its second ending.
 *
 * `lastBeats` keeps only that many quarter notes of the last bar, for one that already leads into the next section.
 * `fix` corrects slips in the transcription: "9 F3 F#3" turns every F3 in bar 9 into an F sharp, and "1 G5 F5+G5"
 * adds the F that was left out of the chord in bar 1. `slurs: false` leaves slurs out, where they tangle.
 */
export function crop(xml, bars, { lastBeats, fix = [], slurs = true } = {}) {
  const wanted = String(bars).split(',').flatMap((range) => {
    const [from, to = from] = range.split('-').map(Number);
    if (!(from >= 1 && to >= from)) throw new Error(`Bars must look like "1-8, 10-23", not "${bars}"`);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
  const doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');
  for (const tag of slurs ? REMOVE : [...REMOVE, 'slur']) {
    for (const n of all(doc, tag)) {
      // An 8va line changes which notes the page shows, so it stays.
      if (tag === 'direction' && all(n, 'octave-shift').length) continue;
      n.parentNode?.removeChild(n);
    }
  }
  for (const part of all(doc, 'part')) {
    // The clefs, key and time signature that hold where each bar begins, and after the last one.
    const measures = Array.from(part.childNodes).filter((n) => n.nodeName === 'measure');
    const signs = [new Map()];
    for (const bar of measures) {
      const now = new Map(signs.at(-1));
      for (const a of all(bar, 'attributes')) for (const c of Array.from(a.childNodes)) if (c.nodeType === 1) now.set(nameOf(c), c);
      signs.push(now);
      part.removeChild(bar);
    }
    for (const f of fix) {
      const [n, was, now] = f.split(' ');
      if (!correct(doc, measures[n - 1], was, now)) throw new Error(`There is no ${was} in bar ${n} to correct`);
    }
    let after = new Map();
    const kept = wanted.map((n) => {
      const bar = measures[n - 1];
      if (!bar) throw new Error(`The score has no bar ${n}`);
      inherit(doc, bar, [...signs[n - 1]].filter(([k, c]) => after.get(k) !== c));
      after = signs[n];
      return part.appendChild(bar);
    });
    // Everything is played once, so repeat signs and the brackets over first and second endings go.
    for (const line of all(part, 'barline')) if (child(line, 'repeat') || child(line, 'ending')) line.parentNode.removeChild(line);
    if (lastBeats) shorten(kept.at(-1), lastBeats * Number(after.get('divisions').textContent));
    kept.forEach((bar, i) => bar.setAttribute('number', String(kept[0].getAttribute('implicit') === 'yes' ? i : i + 1)));
    finish(doc, part, kept.at(-1));
  }
  return new XMLSerializer().serializeToString(doc);
}

const ALTER = { '': 0, '#': 1, b: -1, '##': 2, bb: -2 };
const SIGN = { '': 'natural', '#': 'sharp', b: 'flat', '##': 'double-sharp', bb: 'flat-flat' };

function correct(doc, bar, was, now) {
  const [from, ...to] = [was, ...now.split('+')].map((name) => {
    const [, step, sign, octave] = /^([A-G])(##|#|bb|b|)(\d)$/.exec(name) ?? [];
    if (!step) throw new Error(`"${name}" is not a note, such as F#3`);
    return { step, sign, octave };
  });
  const element = (tag, text) => doc.createElement(tag).appendChild(doc.createTextNode(text)).parentNode;
  const put = (note, { step, sign, octave }, show) => {
    const pitch = child(note, 'pitch');
    for (const c of Array.from(pitch.childNodes)) pitch.removeChild(c);
    pitch.appendChild(element('step', step));
    if (sign) pitch.appendChild(element('alter', String(ALTER[sign])));
    pitch.appendChild(element('octave', octave));
    const old = child(note, 'accidental');
    if (old) note.removeChild(old);
    if (show) note.insertBefore(element('accidental', SIGN[sign]), ['time-modification', 'stem', 'notehead', 'staff', 'beam', 'notations'].map((t) => child(note, t)).find(Boolean) ?? null);
  };
  let found = 0;
  for (const note of all(bar, 'note')) {
    const [step, alter, octave] = ['step', 'alter', 'octave'].map((t) => all(note, t)[0]?.textContent ?? '0');
    if (step !== from.step || Number(alter) !== ALTER[from.sign] || octave !== from.octave) continue;
    for (const extra of to.slice(1)) {
      const copy = bar.insertBefore(note.cloneNode(true), note.nextSibling);
      if (!child(copy, 'chord')) copy.insertBefore(doc.createElement('chord'), copy.firstChild);
      put(copy, extra, false);
    }
    // One sign holds for the rest of the bar.
    put(note, to[0], to.length === 1 && !found);
    found++;
  }
  return found > 0;
}

/** Cut a bar off after `limit` divisions. */
function shorten(bar, limit) {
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
}

/** Close the last bar with a double line, and drop slurs and ties whose other end was cut off. */
function finish(doc, part, last) {
  for (const b of all(last, 'barline')) if (b.getAttribute('location') !== 'left') last.removeChild(b);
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
  let attributes = child(bar, 'attributes');
  const first = Array.from(bar.childNodes).find((n) => n.nodeType === 1);
  if (!attributes || attributes !== first) bar.insertBefore((attributes = doc.createElement('attributes')), first);
  const own = Array.from(attributes.childNodes).filter((n) => n.nodeType === 1);
  const has = new Set(own.map(nameOf));
  const order = ['divisions', 'key', 'time', 'staves', 'part-symbol', 'instruments', 'clef', 'staff-details', 'transpose'];
  const merged = [...signs.filter(([k]) => !has.has(k)).map(([, c]) => c.cloneNode(true)), ...own];
  for (const c of Array.from(attributes.childNodes)) attributes.removeChild(c);
  for (const c of merged.sort((a, b) => order.indexOf(a.nodeName) - order.indexOf(b.nodeName))) attributes.appendChild(c);
}

/**
 * Put the voices on a stave in order of height, because the engraver hangs rests above the first voice and below the
 * last. Three voices leave no room for rests at all.
 */
function sortVoices(doc) {
  // An 8va line reaches from one note to another and may cover the wrong ones once voices have moved.
  if (all(doc, 'octave').length) return;
  const height = (layer) => {
    const notes = all(layer, 'note').map((n) => Number(n.getAttribute('oct')) * 7 + 'cdefgab'.indexOf(n.getAttribute('pname')));
    return notes.length ? notes.reduce((a, b) => a + b) / notes.length : 0;
  };
  for (const staff of all(doc, 'staff')) {
    const layers = Array.from(staff.childNodes).filter((n) => n.nodeName === 'layer');
    if (layers.length < 2) continue;
    layers.sort((a, b) => height(b) - height(a)).forEach((layer, i) => staff.appendChild(layer).setAttribute('n', String(i + 1)));
    if (layers.length < 3) continue;
    for (const rest of all(staff, 'rest')) {
      const space = doc.createElement('space');
      for (const a of ['dur', 'dots', 'dur.ppq']) if (rest.hasAttribute(a)) space.setAttribute(a, rest.getAttribute(a));
      rest.parentNode.replaceChild(space, rest);
    }
  }
}

/** Engrave once to give every note a lasting id, then list what has to be played and when. */
export function convert(toolkit, xml) {
  toolkit.resetOptions();
  toolkit.setOptions({ breaks: 'none', header: 'none', footer: 'none', xmlIdSeed: 1 });
  if (!toolkit.loadData(xml)) throw new Error('Verovio could not read the score');
  const doc = new DOMParser().parseFromString(toolkit.getMEI({ removeIds: false }), 'text/xml');
  sortVoices(doc);
  // Without dates and indents, building the same score twice gives the same small file.
  for (const n of all(doc, 'application')) n.removeAttribute('isodate');
  const mei = new XMLSerializer().serializeToString(doc).replace(/>\s+</g, '><');
  const id = (n) => n.getAttribute('xml:id');

  const barOf = new Map();
  all(doc, 'measure').forEach((m, i) => {
    for (const n of all(m, 'note')) barOf.set(id(n), m.getAttribute('n') ?? String(i + 1));
  });
  const grace = new Set();
  for (const n of [...all(doc, 'note'), ...all(doc, 'chord')]) {
    if (n.getAttribute('grace') || n.parentNode?.nodeName === 'graceGrp') for (const x of n.nodeName === 'note' ? [n] : all(n, 'note')) grace.add(id(x));
  }

  // Grace notes are ornaments here: they may be played, or not.
  if (!toolkit.loadData(mei)) throw new Error('Verovio could not read back its own score');
  const gracePitch = new Map([...grace].map((n) => [n, toolkit.getMIDIValuesForElement(n).pitch]));
  // The engraver would let them, and the rolling of a chord, push other notes off the beat, so count beats without them.
  const plain = new DOMParser().parseFromString(mei, 'text/xml');
  for (const n of all(plain, '*')) if (n.nodeName === 'arpeg' || n.nodeName === 'graceGrp' || n.getAttribute('grace')) n.parentNode?.removeChild(n);
  if (!toolkit.loadData(new XMLSerializer().serializeToString(plain))) throw new Error('Verovio could not read the score without its grace notes');
  const onsets = new Map();
  const ends = new Map();
  for (const step of toolkit.renderToTimemap()) {
    for (const n of step.on ?? []) onsets.set(n, step.qstamp);
    for (const n of step.off ?? []) ends.set(n, step.qstamp);
  }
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
  const notes = [];
  for (const [n, onset] of onsets) {
    if (heldFrom.has(n)) continue;
    const { pitch } = toolkit.getMIDIValuesForElement(n);
    if (pitch) notes.push({ id: n, midi: pitch, onset: Math.round(onset * 960) / 960, bar: Number(barOf.get(n)) || 0, ...(tied.has(n) ? { tied: tied.get(n) } : {}) });
  }
  notes.sort((a, b) => a.onset - b.onset || a.midi - b.midi);
  const shift = notes[0]?.onset ?? 0;

  // Pitches that ornaments may add, with the stretch of music in which they may sound.
  const ornaments = [];
  const NEAR = [-2, -1, 1, 2];
  for (const tag of ['trill', 'mordent', 'turn']) {
    for (const o of all(doc, tag)) {
      const target = o.getAttribute('startid')?.slice(1);
      const n = notes.find((x) => x.id === target) ?? null;
      if (n) ornaments.push({ from: n.onset - shift, to: (ends.get(target) ?? n.onset + 1) - shift, midi: NEAR.map((d) => n.midi + d) });
    }
  }
  const flat = all(doc, 'note');
  flat.forEach((g, i) => {
    if (!grace.has(id(g))) return;
    const pitch = gracePitch.get(id(g));
    const main = flat.slice(i + 1).find((x) => !grace.has(id(x)));
    const at = notes.find((x) => x.id === (main && id(main)));
    if (pitch && at) ornaments.push({ from: at.onset - shift, to: at.onset - shift, midi: [pitch] });
  });
  return { mei, notes: notes.map((n) => ({ ...n, onset: n.onset - shift })), ornaments };
}

if (process.argv[1]?.endsWith('build-excerpts.mjs')) {
  const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
  const folder = process.argv[2];
  const list = JSON.parse(readFileSync(option('--list', 'tools/excerpts.json'), 'utf8'));
  const out = option('--out', 'src/excerpts');
  const toolkit = new VerovioToolkit(await createVerovioModule());
  mkdirSync(out, { recursive: true });
  const index = [];
  for (const { file, bars, lastBeats, fix, slurs, ...about } of list) {
    const { mei, notes, ornaments } = convert(toolkit, crop(readScore(join(folder, file)), bars, { lastBeats, fix, slurs }));
    // Two voices sharing a key at the same moment are one key press.
    const keys = new Set(notes.map((n) => `${n.onset} ${n.midi}`)).size;
    const info = { ...about, keys };
    index.push(info);
    writeFileSync(join(out, `${about.id}.json`), JSON.stringify({ ...info, notes, ornaments, mei }));
    const onsets = new Set(notes.map((n) => n.onset)).size;
    console.log(`${about.id.padEnd(28)} level ${String(about.level).padStart(2)} ${String(keys).padStart(4)} keys ${String(onsets).padStart(4)} onsets  ${basename(file)} bars ${bars}`);
  }
  writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}
