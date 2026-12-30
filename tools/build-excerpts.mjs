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

const REMOVE = ['lyric', 'harmony', 'print', 'defaults', 'credit', 'direction', 'sound', 'technical', 'figured-bass', 'part-name', 'part-abbreviation', 'part-name-display', 'part-abbreviation-display'];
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

/** Keep bars `from` to `to`, counted from 1 with any pickup bar as the first. */
export function crop(xml, from, to) {
  const doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');
  for (const tag of REMOVE) {
    for (const n of all(doc, tag)) {
      // An 8va line changes which notes the page shows, so it stays.
      if (tag === 'direction' && all(n, 'octave-shift').length) continue;
      n.parentNode?.removeChild(n);
    }
  }
  for (const part of all(doc, 'part')) {
    const bars = Array.from(part.childNodes).filter((n) => n.nodeName === 'measure');
    const carried = new Map();
    bars.forEach((bar, i) => {
      if (i + 1 < from) {
        for (const a of Array.from(bar.childNodes).filter((n) => n.nodeName === 'attributes')) {
          for (const c of Array.from(a.childNodes)) if (c.nodeType === 1) carried.set(c.nodeName + (c.getAttribute('number') ?? ''), c);
        }
      }
      if (i + 1 < from || i + 1 > to) part.removeChild(bar);
    });
    const first = bars[from - 1];
    if (carried.size) {
      let attributes = child(first, 'attributes');
      if (!attributes) first.insertBefore((attributes = doc.createElement('attributes')), first.firstChild);
      const own = new Set(Array.from(attributes.childNodes).filter((n) => n.nodeType === 1).map((c) => c.nodeName + (c.getAttribute('number') ?? '')));
      const order = ['divisions', 'key', 'time', 'staves', 'part-symbol', 'instruments', 'clef', 'staff-details', 'transpose'];
      const merged = [...[...carried].filter(([k]) => !own.has(k)).map(([, c]) => c), ...Array.from(attributes.childNodes).filter((n) => n.nodeType === 1)];
      for (const c of Array.from(attributes.childNodes)) attributes.removeChild(c);
      for (const c of merged.sort((a, b) => order.indexOf(a.nodeName) - order.indexOf(b.nodeName))) attributes.appendChild(c);
    }
    for (const repeat of all(part, 'repeat')) repeat.parentNode.removeChild(repeat);
    for (const ending of all(part, 'ending')) ending.parentNode.removeChild(ending);
  }
  return new XMLSerializer().serializeToString(doc);
}

/** Engrave once to give every note a lasting id, then list what has to be played and when. */
export function convert(toolkit, xml) {
  toolkit.resetOptions();
  toolkit.setOptions({ breaks: 'none', header: 'none', footer: 'none', xmlIdSeed: 1 });
  if (!toolkit.loadData(xml)) throw new Error('Verovio could not read the score');
  const mei = toolkit.getMEI({ removeIds: false });
  const doc = new DOMParser().parseFromString(mei, 'text/xml');
  const id = (n) => n.getAttribute('xml:id');

  const barOf = new Map();
  all(doc, 'measure').forEach((m, i) => {
    for (const n of all(m, 'note')) barOf.set(id(n), m.getAttribute('n') ?? String(i + 1));
  });
  const grace = new Set();
  for (const n of [...all(doc, 'note'), ...all(doc, 'chord')]) {
    if (n.getAttribute('grace') || n.parentNode?.nodeName === 'graceGrp') for (const x of n.nodeName === 'note' ? [n] : all(n, 'note')) grace.add(id(x));
  }

  // Grace notes count as ornaments here, so they may not push the note they decorate off its beat.
  if (!toolkit.loadData(mei.replaceAll('grace="acc"', 'grace="unacc"'))) throw new Error('Verovio could not read back its own score');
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
    if (grace.has(n) || heldFrom.has(n)) continue;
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
    const { pitch } = toolkit.getMIDIValuesForElement(id(g));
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
  for (const { file, from, to, ...about } of list) {
    const { mei, notes, ornaments } = convert(toolkit, crop(readScore(join(folder, file)), from, to));
    // Two voices sharing a key at the same moment are one key press.
    const keys = new Set(notes.map((n) => `${n.onset} ${n.midi}`)).size;
    const info = { ...about, keys };
    index.push(info);
    writeFileSync(join(out, `${about.id}.json`), JSON.stringify({ ...info, notes, ornaments, mei }));
    const onsets = new Set(notes.map((n) => n.onset)).size;
    console.log(`${about.id.padEnd(28)} level ${String(about.level).padStart(2)} ${String(keys).padStart(4)} keys ${String(onsets).padStart(4)} onsets  ${basename(file)} bars ${from}-${to}`);
  }
  writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}
