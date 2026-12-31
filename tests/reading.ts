import { DOMParser, type Element } from '@xmldom/xmldom';

const SIGN: Record<string, number> = { n: 0, s: 1, f: -1, x: 2, ss: 2, ff: -2, ns: 1, nf: -1 };
const STEP: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const elements = (n: Element) => Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1);

/**
 * The key that someone reading the page would press for each printed note, by the id of the note. It goes by what they
 * see: the key signature, the signs so far in the bar and any 8va line, not by the pitch the file has for playback.
 */
export function readPage(mei: string): Map<string, number> {
  const page = new DOMParser().parseFromString(mei, 'text/xml').documentElement!;
  const all = (n: Element, tag: string) => Array.from(n.getElementsByTagName(tag)) as Element[];
  const keys: Record<string, (step: string) => number> = {};
  const notes: { id: string; bar: number; staff: string; at: number; step: string; octave: number; sign: string | null; held: boolean; key: (step: string) => number }[] = [];
  const places = new Map<string, { staff: string; at: number }>();
  const held = new Set(all(page, 'tie').map((tie) => tie.getAttribute('endid')?.slice(1)));
  let bar = 0;
  let barStart = 0;

  const readBar = (measure: Element) => {
    let barEnd = barStart;
    for (const staff of all(measure, 'staff')) {
      for (const layer of all(staff, 'layer')) {
        let now = barStart;
        const visit = (n: Element, on: string, inside: boolean) => {
          const at = n.getAttribute('staff') ?? on;
          places.set(n.getAttribute('xml:id') ?? '', { staff: at, at: now });
          const grace = n.nodeName === 'graceGrp' || n.hasAttribute('grace');
          if (n.nodeName === 'note') {
            const sign = n.getAttribute('accid') ?? all(n, 'accid')[0]?.getAttribute('accid') ?? null;
            const id = n.getAttribute('xml:id')!;
            notes.push({ id, bar, staff: at, at: now, step: n.getAttribute('pname')!, octave: Number(n.getAttribute('oct')), sign, held: held.has(id), key: keys[at]! });
          } else for (const c of elements(n)) visit(c, at, inside || grace || n.nodeName === 'chord');
          if (!inside && !grace && ['note', 'chord', 'rest', 'space'].includes(n.nodeName)) now += Number(n.getAttribute('dur.ppq') ?? 4 / Number(n.getAttribute('dur')));
        };
        visit(layer, staff.getAttribute('n')!, false);
        barEnd = Math.max(barEnd, now);
      }
    }
    barStart = barEnd;
    bar++;
  };
  const setKey = (n: Element, staves: string[]) => {
    const [, count, kind] = /^(\d)([sf]?)$/.exec(n.getAttribute('sig') ?? '') ?? [];
    const [order, by] = kind === 'f' ? ['beadgcf', -1] : ['fcgdaeb', 1];
    for (const s of staves) keys[s] = (step) => (order.indexOf(step) < Number(count) ? by : 0);
  };
  const walk = (n: Element) => {
    if (n.nodeName === 'measure') return readBar(n);
    if (n.nodeName === 'keySig') {
      const staff = (n.parentNode as Element).getAttribute('n');
      return setKey(n, (n.parentNode as Element).nodeName === 'staffDef' ? [staff!] : ['1', '2']);
    }
    for (const c of elements(n)) walk(c);
  };
  walk(page);

  const lines = all(page, 'octave').map((line) => {
    const [from, to] = ['startid', 'endid'].map((a) => places.get(line.getAttribute(a)!.slice(1))!);
    return { staff: line.getAttribute('staff') ?? from!.staff, from: from!.at, to: to!.at, up: (line.getAttribute('dis.place') === 'below' ? -1 : 1) * (line.getAttribute('dis') === '15' ? 24 : 12) };
  });
  const read = new Map<string, number>();
  const signs = new Map<string, number>();
  // Of notes struck together, one with a sign counts first, since its sign also holds for the same note in another voice.
  for (const n of notes.sort((a, b) => a.bar - b.bar || a.at - b.at || Number(b.sign != null) - Number(a.sign != null))) {
    const place = `${n.bar} ${n.staff} ${n.step}${n.octave}`;
    if (n.held && !n.sign) continue;
    if (n.sign) signs.set(place, SIGN[n.sign]!);
    const line = lines.find((l) => l.staff === n.staff && l.from <= n.at && n.at <= l.to);
    read.set(n.id, 12 * (n.octave + 1) + STEP[n.step]! + (signs.get(place) ?? n.key(n.step)) + (line?.up ?? 0));
  }
  return read;
}
