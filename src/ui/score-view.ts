import type { Mark, Marking, WrongNote } from '../core/marking.ts';
import { noteName, type ScoreGroup } from '../core/score.ts';
import { el, svg } from './dom.ts';
import { engrave, STAFF_AT_FULL_SCALE } from './engraver.ts';
import { styleCalled, type ScoreStyle } from './styles.ts';

/** Where a group of notes struck together sits on the page. */
interface Place {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Top of the stems and beams, where there is free space for a label. */
  roof: number;
  /** Which line of the page it is on. */
  line: number;
}

/** One printed notehead. */
interface Head {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Top of the note with its stem and whatever is printed over it. */
  crown: number;
  /** Its height on the staff as a count of white keys. */
  step: number;
}

/** Something printed that several notes share: the stem of a chord with its flag, or the beam over a few notes. */
interface Shared {
  parts: Element[];
  notes: Element[];
  beam: boolean;
}

/** No more than this many notes and chords fly off the page at a time, which is plenty and keeps slow computers in step. */
const MOST_IN_FLIGHT = 30;
/** How long the page before stays in the document, because notes that are still flying off it are drawn with its symbols. */
const LEAVING_MS = 2000;
/** Pixels to leave free above the music. */
const ABOVE = 42;
const LETTERS = 'CDEFGAB';
const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];

/** The printed score, with a moving marker, notes that light up as they are played, and names for wrong ones. */
export class ScoreView {
  /** Called with the nearest group when the score is clicked. */
  onPick: ((group: number) => void) | null = null;
  private readonly host: HTMLElement;
  private page = el('div', { class: 'page' });
  private readonly marker = el('div', { class: 'marker', hidden: true });
  private readonly labels = el('div', { class: 'labels' });
  private readonly flights = el('div', { class: 'flights', 'aria-hidden': 'true' });
  private groups: readonly ScoreGroup[] = [];
  /** The printed notes of each key, and any notes tied on to them. */
  private noteheads: Element[][][] = [];
  private tied: Element[][][] = [];
  private shared = new Map<Element, Shared[]>();
  /** Chords whose stem has already flown off with a note. */
  private readonly flown = new Set<Element>();
  private heads: Head[][][] = [];
  private places: (Place | null)[] = [];
  /** The lines of the page with everything that is printed over and under them. */
  private lines: { top: number; bottom: number }[] = [];
  private mei = '';
  private staff = 44;
  private style = styleCalled('');
  private marks: readonly (readonly Mark[])[] = [];
  private wrong: readonly WrongNote[] = [];
  private named = false;
  /** Keys to draw attention to. */
  private slow: ReadonlySet<number> = new Set();
  private at: number | null = null;
  /** The line that the marker was last seen on. */
  private line = -1;
  private width = 0;
  private request = 0;
  /** A score drawn before it is wanted. */
  private ahead: { mei: string; style: ScoreStyle; staff: number; width: number; drawn: Promise<string | null> } | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    host.append(this.page, this.marker, this.labels, this.flights);
    host.addEventListener('click', (e) => {
      const origin = host.getBoundingClientRect();
      const group = this.nearest(e.clientX - origin.left, e.clientY - origin.top);
      if (group >= 0) this.onPick?.(group);
    });
    new ResizeObserver(() => {
      if (this.mei && Math.abs(host.clientWidth - this.width) > 8) void this.draw();
    }).observe(host);
  }

  /** Puts up another score. The one before makes way for it. */
  async show(mei: string, groups: readonly ScoreGroup[]): Promise<void> {
    this.mei = mei;
    this.groups = groups;
    this.marks = [];
    this.wrong = [];
    this.named = false;
    this.at = null;
    await this.draw(true);
  }

  /** Draws a score that will be shown soon, so that it can be put up at once. */
  async prepare(mei: string): Promise<void> {
    this.ahead = { mei, style: this.style, staff: this.staffHeight, width: this.host.clientWidth, drawn: this.engrave(mei) };
    await this.ahead.drawn;
  }

  /** Staff height in pixels, and which house style to engrave in. */
  async dress(staff: number, style: string): Promise<void> {
    this.staff = staff;
    this.style = styleCalled(style);
    if (this.mei) await this.draw();
  }

  /** Puts a soft light behind every note on these keys, until it is played. */
  highlight(keys: Iterable<number>): void {
    this.slow = new Set(keys);
    this.placeLights();
  }

  /** Back to a clean page. */
  clear(): void {
    this.flown.clear();
    this.wrong = [];
    this.setMarks([]);
    this.annotate(false);
  }

  /** Keep up with a player: colour what has changed since the last call, and let it fly off the page. */
  follow({ marks, wrong }: Pick<Marking, 'marks' | 'wrong'>): void {
    const before = this.marks;
    const known = new Set(this.wrong.map(idOf));
    this.setMarks(marks);
    this.wrong = wrong;
    marks.forEach((group, g) => {
      for (const kind of ['hit', 'missed'] as const) {
        const changed = group.flatMap((mark, k) => (mark === kind && mark !== (before[g]?.[k] ?? 'unreached') ? (this.noteheads[g]?.[k] ?? []) : []));
        if (changed.length) this.fly(kind, changed);
      }
    });
    for (const w of wrong) if (!known.has(idOf(w))) this.flyWrong(w);
  }

  /** The final word: every note in its colour, and the name of each wrong note above its place. */
  settle({ marks, wrong }: Pick<Marking, 'marks' | 'wrong'>): void {
    this.setMarks(marks);
    this.wrong = wrong;
    this.annotate(true);
  }

  /** Put the marker on a group and keep its line in view, or hide it. */
  setMarker(group: number | null): void {
    if (group === this.at) return;
    this.at = group;
    this.placeMarker();
  }

  private placeMarker(): void {
    const p = this.at == null ? null : this.places[this.at];
    this.marker.hidden = !p;
    if (!p) return;
    this.marker.style.left = `${p.left - 7}px`;
    this.marker.style.top = `${p.top - 16}px`;
    this.marker.style.width = `${p.right - p.left + 14}px`;
    this.marker.style.height = `${p.bottom - p.top + 32}px`;
    // Along a line the marker glides. To the start of the next one it jumps, or it would seem to run backwards.
    if (p.line !== this.line) for (const glide of this.marker.getAnimations()) glide.finish();
    this.line = p.line;
    this.keepInView(p.line);
  }

  private placeLights(): void {
    for (const light of this.page.querySelectorAll('.light')) light.remove();
    this.groups.forEach(({ keys }, g) =>
      keys.forEach(({ midi }, k) => {
        for (const note of this.slow.has(midi) ? (this.noteheads[g]?.[k] ?? []) : []) {
          const head = note.querySelector<SVGGraphicsElement>('.notehead');
          if (!head) continue;
          const { x, y, width, height } = head.getBBox();
          note.prepend(svg('circle', { class: 'light', cx: x + width / 2, cy: y + height / 2, r: height * 1.15 }));
        }
      }),
    );
  }

  private get staffHeight(): number {
    return this.staff * (this.style.size ?? 1);
  }

  private setMarks(marks: readonly (readonly Mark[])[]): void {
    this.marks = marks;
    const touched = new Set<Shared>();
    this.groups.forEach((_, g) =>
      this.noteheads[g]?.forEach((heads, k) => {
        const mark = marks[g]?.[k] ?? 'unreached';
        for (const h of [...heads, ...this.tied[g]![k]!]) {
          if (markOf(h) === mark) continue;
          h.setAttribute('data-mark', mark);
          for (const s of this.shared.get(h) ?? []) touched.add(s);
        }
      }),
    );
    for (const { parts, notes, beam } of touched) for (const p of parts) p.setAttribute('data-mark', sharedMark(notes.map(markOf), beam));
  }

  /** Stems of chords and beams, by the notes that hang on them. */
  private findShared(): void {
    this.shared.clear();
    const played = new Set([...this.noteheads, ...this.tied].flat(2));
    for (const owner of this.page.querySelectorAll('g.chord, g.beam')) {
      const beam = owner.classList.contains('beam');
      const parts = [...owner.children].filter((c) => (beam ? c.tagName === 'polygon' : !c.classList.contains('note')));
      const shared = { parts, notes: [...owner.querySelectorAll('g.note')].filter((n) => played.has(n)), beam };
      for (const n of shared.notes) this.shared.set(n, [...(this.shared.get(n) ?? []), shared]);
    }
  }

  /** Lifts a coloured copy of these notes off the page, or drops it. Notes on one stem go together and take it along. */
  private fly(kind: Mark, notes: readonly Element[]): void {
    const owners = new Set(notes.map((n) => n.closest('g.chord') ?? n));
    for (const owner of owners) {
      const own = notes.filter((n) => n === owner || owner.contains(n));
      const parts = own.flatMap((n) => [...n.children]);
      if (!own.includes(owner) && !this.flown.has(owner)) parts.push(...[...owner.children].filter((c) => !c.classList.contains('note')));
      this.flown.add(owner);
      this.launch(kind, parts);
    }
  }

  /** A wrong note takes off from where it belongs on the staff, under the name of the key that was played. */
  private flyWrong(w: WrongNote): void {
    const k = w.key ?? this.closest(w);
    const [note, head] = [this.noteheads[w.group]?.[k]?.[0], this.heads[w.group]?.[k]?.[0]];
    if (!note || !head) return;
    const parts = [...note.children].filter((c) => c.matches('.notehead, .stem'));
    this.launch('wrong', parts, { up: ((stepOf(w.midi) - head.step) * this.staffHeight) / 8, name: noteName(w.midi), above: head.crown });
  }

  private launch(kind: Mark, parts: readonly Element[], { up = 0, name = '', above = Infinity } = {}): void {
    // A whole note has an empty stem.
    const drawn = parts.filter((p): p is SVGGraphicsElement => p instanceof SVGGraphicsElement && p.childElementCount > 0);
    const heads = drawn.filter((p) => p.classList.contains('notehead'));
    const toPage = drawn[0]?.getScreenCTM();
    if (!heads.length || !toPage) return;
    const origin = this.host.getBoundingClientRect();
    const all = around(drawn);
    const middle = around(heads);
    const top = all.y * toPage.d + toPage.f - origin.top - up;
    const flight = el('span', { class: `flight ${kind}` });
    flight.style.left = `${all.x * toPage.a + toPage.e - origin.left}px`;
    flight.style.top = `${top}px`;
    // It turns around its noteheads.
    flight.style.setProperty('--x', `${(middle.x + middle.width / 2 - all.x) * toPage.a}px`);
    flight.style.setProperty('--y', `${(middle.y + middle.height / 2 - all.y) * toPage.d}px`);
    flight.style.setProperty('--staff', `${this.staffHeight}px`);
    const copies = drawn.map((p) => p.cloneNode(true) as Element);
    for (const c of copies.flatMap((c) => [c, ...c.querySelectorAll('*')])) for (const a of ['id', 'data-mark']) c.removeAttribute(a);
    const [width, height] = [all.width * toPage.a, all.height * toPage.d];
    flight.append(svg('svg', { viewBox: `${all.x} ${all.y} ${all.width} ${all.height}`, width, height }, ...copies));
    if (name) {
      const label = el('b', {}, name);
      label.style.bottom = `${height + 6 + Math.max(0, top - above)}px`;
      flight.append(label);
    }
    flight.addEventListener('animationend', (e) => e.target === flight && flight.remove());
    this.flights.append(flight);
    while (this.flights.childElementCount > MOST_IN_FLIGHT) this.flights.firstElementChild!.remove();
  }

  private annotate(on: boolean): void {
    this.named = on;
    this.labels.replaceChildren();
    if (!on) return;
    const taken: DOMRect[] = [];
    const byNote = new Map<string, { g: number; key: number | null; names: Set<string> }>();
    for (const w of this.wrong) {
      const id = `${w.group}/${w.key}`;
      if (!byNote.has(id)) byNote.set(id, { g: w.group, key: w.key, names: new Set() });
      byNote.get(id)!.names.add(noteName(w.midi));
    }
    for (const { g, key, names } of byNote.values()) {
      const p = this.places[g];
      if (!p) continue;
      // Beside the note it was played for, or over the whole group if it was one too many.
      const head = key == null ? null : this.heads[g]?.[key]?.[0];
      const label = el('span', { class: 'wrong-label', title: `Wrong note played here: ${[...names].join(', ')}` }, [...names].join(' '));
      const top = head ? head.crown : p.roof;
      label.style.left = `${head ? head.left + head.width / 2 : (p.left + p.right) / 2}px`;
      label.style.top = `${top}px`;
      this.labels.append(label);
      // Neighbouring labels stack rather than hide each other.
      const box = label.getBoundingClientRect();
      const hidden = taken.filter((t) => t.left < box.right + 2 && t.right + 2 > box.left && t.top < box.bottom && t.bottom > box.top);
      const lift = hidden.length ? box.bottom - Math.min(...hidden.map((t) => t.top)) + 2 : 0;
      if (lift) label.style.top = `${top - lift}px`;
      taken.push(label.getBoundingClientRect());
    }
  }

  /** The key of its group that is printed nearest to a wrong note. */
  private closest(w: WrongNote): number {
    const away = this.groups[w.group]!.keys.map((k) => Math.abs(k.midi - w.midi));
    return away.indexOf(Math.min(...away));
  }

  /** Noteheads are small, so a click anywhere in a line goes to the closest one. */
  private nearest(x: number, y: number): number {
    const away = (from: number, at: number, to: number) => Math.max(from - at, 0, at - to);
    const distances = this.places.map((p) => (p ? away(p.top, y, p.bottom) * 4 + away(p.left, x, p.right) : Infinity));
    return distances.indexOf(Math.min(...distances));
  }

  /** Keeps a line in view together with the next one, so that reading ahead never runs off the page. */
  private keepInView(line: number): void {
    // The desk sticks to the top of the window once the page has scrolled that far, or in a low window only the controls.
    const strip = ['.desk', '.controls'].map((s) => document.querySelector(s)!.getBoundingClientRect()).find((r) => r.height > 0)!;
    const origin = this.host.getBoundingClientRect().top;
    const top = origin + this.lines[line]!.top;
    const end = origin + (this.lines[line + 1] ?? this.lines[line]!).bottom;
    const underDesk = scrollY + top - strip.height - 20;
    // Before the first note, go no further down than it takes, so that the title and the difficulty stay in view if they can.
    const first = this.at === 0;
    if (!first && top >= strip.bottom && end <= innerHeight) return;
    const to = Math.max(0, first ? Math.min(underDesk, scrollY + end + 14 - innerHeight) : underDesk);
    if (Math.abs(to - scrollY) < 4) return;
    // A new score and a fresh start are there at once. While someone plays, the page glides.
    const calm = first || matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' });
  }

  private engrave(mei: string, wanted?: () => boolean): Promise<string | null> {
    // A line of text goes above the first staff, whatever the size of the music. The brace is drawn outside the staves.
    const options = { pageMarginTop: Math.max(70, Math.round((ABOVE * STAFF_AT_FULL_SCALE) / this.staffHeight)), pageMarginBottom: 60, pageMarginLeft: 50, pageMarginRight: 10, spacingSystem: 9, spacingStaff: 11, minLastJustification: 0.6 };
    return engrave(mei, this.style, { staff: this.staffHeight, width: this.host.clientWidth, options }, wanted);
  }

  private async draw(another = false): Promise<void> {
    const request = ++this.request;
    const { style, ahead } = this;
    this.width = this.host.clientWidth;
    const ready = ahead?.mei === this.mei && ahead.style === style && ahead.staff === this.staffHeight && ahead.width === this.width;
    const drawn = await (ready ? ahead.drawn : this.engrave(this.mei, () => request === this.request));
    if (drawn == null || request !== this.request) return;
    this.host.dataset.style = style.id;
    const before = this.page;
    this.page = el('div', { class: 'page' });
    this.page.innerHTML = drawn;
    before.replaceWith(this.page);
    if (!another) this.flights.replaceChildren();
    const find = (ids: readonly string[] = []) => ids.map((id) => this.page.querySelector(`#${CSS.escape(id)}`)).filter((n) => n != null);
    this.noteheads = this.groups.map((g) => g.keys.map((k) => find(k.ids)));
    this.tied = this.groups.map((g) => g.keys.map((k) => find(k.tied)));
    this.flown.clear();
    this.findShared();
    this.measure();
    this.placeLights();
    this.setMarks(this.marks);
    this.annotate(this.named);
    this.placeMarker();
    if (another) this.turnOver(before);
  }

  /** Moves the page before out of the way while the new one comes in. */
  private turnOver(before: HTMLElement): void {
    before.classList.add('leaving');
    this.page.classList.add('arriving');
    this.page.after(before);
    setTimeout(() => before.remove(), LEAVING_MS);
  }

  private measure(): void {
    const origin = this.host.getBoundingClientRect();
    this.heads = this.noteheads.map((keys, g) =>
      keys.map((notes, k) =>
        notes.map((n) => {
          const { left, top, width, height } = (n.querySelector('.notehead') ?? n).getBoundingClientRect();
          return { left: left - origin.left, top: top - origin.top, width, height, crown: n.getBoundingClientRect().top - origin.top, step: stepOf(this.groups[g]!.keys[k]!.midi, n.getAttribute('data-pname')) };
        }),
      ),
    );
    const systems = [...this.page.querySelectorAll('g.system')];
    this.lines = systems.map((s) => {
      // The note in a metronome mark comes from a font that claims far more height than it fills, so go by the words next to it.
      const parts = s.querySelectorAll('g.measure > g:not(.tempo), .tempo tspan[font-size]:not([font-family])');
      const boxes = [...parts].map((p) => p.getBoundingClientRect()).filter((b) => b.height > 0);
      return { top: Math.min(...boxes.map((b) => b.top)) - origin.top, bottom: Math.max(...boxes.map((b) => b.bottom)) - origin.top };
    });
    this.places = this.noteheads.map((keys, g) => {
      const boxes = this.heads[g]!.flat();
      const first = keys.flat()[0];
      if (!first) return null;
      const lines = [...first.closest('g.measure')!.querySelectorAll('g.staff')].map((s) => [...s.querySelectorAll(':scope > path')].map((p) => p.getBoundingClientRect()));
      const top = Math.min(...lines.flat().map((b) => b.top - origin.top), ...boxes.map((b) => b.top));
      const stems = keys.flat().map((n) => (n.closest('g.beam') ?? n.closest('g.chord') ?? n).getBoundingClientRect().top - origin.top);
      return {
        left: Math.min(...boxes.map((b) => b.left)),
        right: Math.max(...boxes.map((b) => b.left + b.width)),
        top,
        bottom: Math.max(...lines.flat().map((b) => b.bottom - origin.top), ...boxes.map((b) => b.top + b.height)),
        roof: Math.min(top, ...stems),
        line: systems.indexOf(first.closest('g.system')!),
      };
    });
  }
}

const idOf = (w: WrongNote) => `${w.midi}@${w.time}`;
const markOf = (note: Element) => (note.getAttribute('data-mark') ?? 'unreached') as Mark;

/** A stem lights up with most of the notes on it, and a beam once they all agree. */
function sharedMark(marks: readonly Mark[], beam: boolean): Mark {
  if (beam) return marks.every((m) => m === marks[0]) ? marks[0]! : 'unreached';
  const count = (mark: Mark) => marks.filter((m) => m === mark).length;
  const [most] = (['hit', 'wrong', 'missed'] as const).toSorted((a, b) => count(b) - count(a));
  return count(most!) ? most! : 'unreached';
}

/** The box around some drawn parts, in the units of the drawing. */
function around(parts: readonly SVGGraphicsElement[]): DOMRect {
  const boxes = parts.map((p) => p.getBBox());
  const [x, y] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return new DOMRect(x, y, Math.max(...boxes.map((b) => b.x + b.width)) - x, Math.max(...boxes.map((b) => b.y + b.height)) - y);
}

/** Counts white keys up to a note, going by the letter it is printed with, or failing that the one it is usually given. */
function stepOf(midi: number, letter: string | null = null): number {
  const i = LETTERS.indexOf(letter?.toUpperCase() ?? noteName(midi)[0]!);
  // C flat belongs to the octave above it, and B sharp to the one below.
  return 7 * Math.round((midi - WHITE_KEYS[i]!) / 12) + i;
}
