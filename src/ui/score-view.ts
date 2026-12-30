import type { Mark, Marking, WrongNote } from '../core/marking.ts';
import { noteName, type ScoreGroup } from '../core/score.ts';
import { el, svg } from './dom.ts';
import { engrave } from './engraver.ts';
import { styleCalled } from './styles.ts';

/** Where a group of notes struck together sits on the page. */
interface Place {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Top of the stems and beams, where there is free space for a label. */
  roof: number;
}

/** One printed notehead. */
interface Head {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Top of the note with its stem and whatever is printed over it. */
  crown: number;
  /** The drawn symbol, to make copies of. */
  shape: SVGGraphicsElement | null;
  /** Its height on the staff as a count of white keys. */
  step: number;
}

/** No more than this many notes fly off the page at a time, which is plenty and keeps slow computers in step. */
const MOST_IN_FLIGHT = 40;
const LETTERS = 'CDEFGAB';
const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];

/** The printed score, with a moving marker, notes that light up as they are played, and names for wrong ones. */
export class ScoreView {
  /** Called with the nearest group when the score is clicked. */
  onPick: ((group: number) => void) | null = null;
  private readonly host: HTMLElement;
  private readonly page = el('div', { class: 'page' }, el('p', { class: 'loading' }, 'Loading the score'));
  private readonly marker = el('div', { class: 'marker', hidden: true });
  private readonly labels = el('div', { class: 'labels' });
  private readonly flights = el('div', { class: 'flights', 'aria-hidden': 'true' });
  private groups: readonly ScoreGroup[] = [];
  /** The printed notes of each key, and any notes tied on to them. */
  private noteheads: Element[][][] = [];
  private tied: Element[][][] = [];
  private heads: Head[][][] = [];
  private places: (Place | null)[] = [];
  private mei = '';
  private staff = 44;
  private style = styleCalled('');
  private marks: readonly (readonly Mark[])[] = [];
  private wrong: readonly WrongNote[] = [];
  private named = false;
  private at: number | null = null;
  private width = 0;
  private request = 0;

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

  async show(mei: string, groups: readonly ScoreGroup[]): Promise<void> {
    this.mei = mei;
    this.groups = groups;
    this.marks = [];
    this.wrong = [];
    this.named = false;
    this.at = null;
    await this.draw();
  }

  /** Staff height in pixels, and which house style to engrave in. */
  async dress(staff: number, style: string): Promise<void> {
    this.staff = staff;
    this.style = styleCalled(style);
    if (this.mei) await this.draw();
  }

  /** Back to a clean page. */
  clear(): void {
    this.flights.replaceChildren();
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
    marks.forEach((group, g) =>
      group.forEach((mark, k) => {
        if (mark === (before[g]?.[k] ?? 'unreached')) return;
        if (mark === 'hit' || mark === 'missed') this.fly(mark, this.heads[g]?.[k] ?? []);
      }),
    );
    for (const w of wrong) {
      if (known.has(idOf(w))) continue;
      const head = this.heads[w.group]?.[w.key ?? this.closest(w)]?.[0];
      if (head) this.fly('wrong', [{ ...head, top: head.top - (stepOf(w.midi) - head.step) * (this.staffHeight / 8) }], noteName(w.midi), head.top);
    }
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
    this.keepInView(p);
  }

  private get staffHeight(): number {
    return this.staff * (this.style.size ?? 1);
  }

  private setMarks(marks: readonly (readonly Mark[])[]): void {
    this.marks = marks;
    this.groups.forEach((_, g) =>
      this.noteheads[g]?.forEach((heads, k) => {
        const mark = marks[g]?.[k] ?? 'unreached';
        for (const h of [...heads, ...this.tied[g]![k]!]) if ((h.getAttribute('data-mark') ?? 'unreached') !== mark) h.setAttribute('data-mark', mark);
      }),
    );
  }

  /**
   * Lifts a coloured copy of a note off the page, or drops it. A wrong one takes the name of the key played with it,
   * written clear of the printed note at `above`.
   */
  private fly(kind: Mark, heads: readonly Head[], name = '', above = Infinity): void {
    for (const h of heads) {
      const flight = el('span', { class: `flight ${kind}` });
      flight.style.left = `${h.left}px`;
      flight.style.top = `${h.top}px`;
      flight.style.setProperty('--staff', `${this.staffHeight}px`);
      if (h.shape) {
        // The outline in its own units, without the transform that puts it in place on the page.
        const { x, y, width, height } = h.shape.getBBox();
        const copy = h.shape.cloneNode(true) as Element;
        copy.removeAttribute('transform');
        flight.append(svg('svg', { viewBox: `${x} ${y} ${width} ${height}`, width: h.width, height: h.height }, copy));
      }
      if (name) {
        const label = el('b', {}, name);
        label.style.bottom = `${h.height + 6 + Math.max(0, h.top - above)}px`;
        flight.append(label);
      }
      flight.addEventListener('animationend', (e) => e.target === flight && flight.remove());
      this.flights.append(flight);
    }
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

  private keepInView(p: Place): void {
    // The strip sticks to the top of the window once the page has scrolled that far.
    const strip = document.querySelector('.strip')!.getBoundingClientRect();
    const top = this.host.getBoundingClientRect().top + p.top;
    const bottom = top + (p.bottom - p.top);
    // Leave room for the next line too, so that reading ahead never runs off the page.
    const line = (p.bottom - p.top) * 1.6;
    if (top < strip.bottom + 10 || (bottom + line > innerHeight && top > strip.height + 60)) {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollBy({ top: top - strip.height - 48, behavior: calm ? 'auto' : 'smooth' });
    }
  }

  private async draw(): Promise<void> {
    const request = ++this.request;
    const { style } = this;
    this.width = this.host.clientWidth;
    const drawn = await engrave(
      this.mei,
      style,
      {
        staff: this.staffHeight,
        width: this.width,
        // The brace is drawn outside the staves.
        options: { pageMarginTop: 90, pageMarginBottom: 60, pageMarginLeft: 50, pageMarginRight: 10, spacingSystem: 14, spacingStaff: 11, minLastJustification: 0.6 },
      },
      () => request === this.request,
    );
    if (drawn == null) return;
    this.host.dataset.style = style.id;
    this.page.innerHTML = drawn;
    this.flights.replaceChildren();
    const find = (ids: readonly string[] = []) => ids.map((id) => this.page.querySelector(`#${CSS.escape(id)}`)).filter((n) => n != null);
    this.noteheads = this.groups.map((g) => g.keys.map((k) => find(k.ids)));
    this.tied = this.groups.map((g) => g.keys.map((k) => find(k.tied)));
    this.measure();
    this.setMarks(this.marks);
    this.annotate(this.named);
    this.placeMarker();
  }

  private measure(): void {
    const origin = this.host.getBoundingClientRect();
    this.heads = this.noteheads.map((keys, g) =>
      keys.map((notes, k) =>
        notes.map((n) => {
          const shape = n.querySelector<SVGGraphicsElement>('.notehead use');
          const { left, top, width, height } = (shape ?? n).getBoundingClientRect();
          return { left: left - origin.left, top: top - origin.top, width, height, crown: n.getBoundingClientRect().top - origin.top, shape, step: stepOf(this.groups[g]!.keys[k]!.midi, n.getAttribute('data-pname')) };
        }),
      ),
    );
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
      };
    });
  }
}

const idOf = (w: WrongNote) => `${w.midi}@${w.time}`;

/** Counts white keys up to a note, going by the letter it is printed with, or failing that the one it is usually given. */
function stepOf(midi: number, letter: string | null = null): number {
  const i = LETTERS.indexOf(letter?.toUpperCase() ?? noteName(midi)[0]!);
  // C flat belongs to the octave above it, and B sharp to the one below.
  return 7 * Math.round((midi - WHITE_KEYS[i]!) / 12) + i;
}
