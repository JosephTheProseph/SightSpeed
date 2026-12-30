import type { VerovioToolkit } from 'verovio/esm';
import type { Mark, Marking } from '../core/marking.ts';
import { noteName, type ScoreGroup } from '../core/score.ts';
import { el } from './dom.ts';

/** Height of a printed staff in pixels at scale 100. */
const STAFF_AT_FULL_SCALE = 72;

interface Place {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Top of the stems and beams, where there is free space for a label. */
  roof: number;
}

let engraver: Promise<VerovioToolkit> | null = null;

/** Verovio is most of the download, so it is only fetched once the page is up. */
function loadEngraver(): Promise<VerovioToolkit> {
  engraver ??= Promise.all([import('verovio/wasm'), import('verovio/esm')]).then(async ([wasm, esm]) => {
    const module = await wasm.default();
    // Errors only. It warns about every tightly packed line. (The package has a function for this but no type for it.)
    module.cwrap('enableLog', null, ['number'])(1);
    return new esm.VerovioToolkit(module);
  });
  return engraver;
}

/** The printed score, with a moving marker, coloured notes and labels for wrong ones. */
export class ScoreView {
  /** Called with the nearest group when the score is clicked. */
  onPick: ((group: number) => void) | null = null;
  private readonly host: HTMLElement;
  private readonly page = el('div', { class: 'page' }, el('p', { class: 'loading' }, 'Loading the score'));
  private readonly marker = el('div', { class: 'marker', hidden: true });
  private readonly labels = el('div', { class: 'labels' });
  private groups: readonly ScoreGroup[] = [];
  /** The printed notes of each key, and any notes tied on to them. */
  private noteheads: Element[][][] = [];
  private tied: Element[][][] = [];
  private places: (Place | null)[] = [];
  private mei = '';
  private staff = 44;
  private marks: readonly (readonly Mark[])[] = [];
  private notes: Pick<Marking, 'marks' | 'wrong'> | null = null;
  private at: number | null = null;
  private width = 0;
  private request = 0;

  constructor(host: HTMLElement) {
    this.host = host;
    host.append(this.page, this.marker, this.labels);
    host.addEventListener('click', (e) => {
      const origin = host.getBoundingClientRect();
      const group = this.nearest(e.clientX - origin.left, e.clientY - origin.top);
      if (group >= 0) this.onPick?.(group);
    });
    new ResizeObserver(() => {
      if (this.mei && Math.abs(host.clientWidth - this.width) > 8) void this.engrave();
    }).observe(host);
  }

  async show(mei: string, groups: readonly ScoreGroup[]): Promise<void> {
    this.mei = mei;
    this.groups = groups;
    this.marks = [];
    this.notes = null;
    this.at = null;
    await this.engrave();
  }

  /** Staff height in pixels. */
  async resize(staff: number): Promise<void> {
    this.staff = staff;
    if (this.mei) await this.engrave();
  }

  setMarks(marks: readonly (readonly Mark[])[]): void {
    this.marks = marks;
    this.groups.forEach((_, g) =>
      this.noteheads[g]?.forEach((heads, k) => {
        const mark = marks[g]?.[k] ?? 'unreached';
        for (const h of [...heads, ...this.tied[g]![k]!]) if ((h.getAttribute('data-mark') ?? 'unreached') !== mark) h.setAttribute('data-mark', mark);
      }),
    );
  }

  /** Mark up the page like a teacher would: a ring around each missed note, and each wrong note named above its place. */
  annotate(marking: Pick<Marking, 'marks' | 'wrong'> | null): void {
    this.notes = marking;
    this.labels.replaceChildren();
    if (!marking) return;
    const origin = this.host.getBoundingClientRect();
    marking.marks.forEach((group, g) =>
      group.forEach((mark, k) => {
        if (mark !== 'missed') return;
        for (const note of this.noteheads[g]?.[k] ?? []) {
          const box = (note.querySelector('.notehead') ?? note).getBoundingClientRect();
          const ring = el('span', { class: 'ring' });
          ring.style.left = `${(box.left + box.right) / 2 - origin.left}px`;
          ring.style.top = `${(box.top + box.bottom) / 2 - origin.top}px`;
          ring.style.width = `${box.width * 1.9}px`;
          ring.style.height = `${box.height * 2.1}px`;
          this.labels.append(ring);
        }
      }),
    );
    const taken: DOMRect[] = [];
    const byGroup = new Map<number, string[]>();
    for (const w of marking.wrong) byGroup.set(w.group, [...new Set([...(byGroup.get(w.group) ?? []), noteName(w.midi)])]);
    for (const [g, names] of byGroup) {
      const p = this.places[g];
      if (!p) continue;
      const label = el('span', { class: 'wrong-label', title: `Wrong note played here: ${names.join(', ')}` }, names.join(' '));
      label.style.left = `${(p.left + p.right) / 2}px`;
      label.style.top = `${p.roof}px`;
      this.labels.append(label);
      // Neighbouring labels stack rather than hide each other.
      const box = label.getBoundingClientRect();
      const hidden = taken.filter((t) => t.left < box.right + 2 && t.right + 2 > box.left && t.top < box.bottom && t.bottom > box.top);
      const lift = hidden.length ? box.bottom - Math.min(...hidden.map((t) => t.top)) + 2 : 0;
      if (lift) label.style.top = `${p.roof - lift}px`;
      taken.push(label.getBoundingClientRect());
    }
  }

  /** Put the marker on a group and keep its line in view, or hide it. */
  setMarker(group: number | null): void {
    this.at = group;
    const p = group == null ? null : this.places[group];
    this.marker.hidden = !p;
    if (!p) return;
    this.marker.style.left = `${p.left - 7}px`;
    this.marker.style.top = `${p.top - 16}px`;
    this.marker.style.width = `${p.right - p.left + 14}px`;
    this.marker.style.height = `${p.bottom - p.top + 32}px`;
    this.keepInView(p);
  }

  /** Noteheads are small, so a click anywhere in a line goes to the closest one. */
  private nearest(x: number, y: number): number {
    const away = (from: number, at: number, to: number) => Math.max(from - at, 0, at - to);
    const distances = this.places.map((p) => (p ? away(p.top, y, p.bottom) * 4 + away(p.left, x, p.right) : Infinity));
    return distances.indexOf(Math.min(...distances));
  }

  private keepInView(p: Place): void {
    const header = Math.max(0, document.querySelector('.cover')!.getBoundingClientRect().bottom);
    const top = this.host.getBoundingClientRect().top + p.top;
    const bottom = top + (p.bottom - p.top);
    // Leave room for the next line too, so that reading ahead never runs off the page.
    const line = (p.bottom - p.top) * 1.6;
    if (top < header + 20 || (bottom + line > innerHeight && top > header + 60)) {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollBy({ top: top - header - 48, behavior: calm ? 'auto' : 'smooth' });
    }
  }

  private async engrave(): Promise<void> {
    const request = ++this.request;
    const toolkit = await loadEngraver();
    if (request !== this.request) return;
    this.width = this.host.clientWidth;
    const scale = (this.staff / STAFF_AT_FULL_SCALE) * 100;
    toolkit.setOptions({
      scale,
      pageWidth: Math.max(600, Math.round((this.width * 100) / scale)),
      pageHeight: 60000,
      adjustPageHeight: true,
      pageMarginTop: 90,
      pageMarginBottom: 60,
      // The brace is drawn outside the staves.
      pageMarginLeft: 50,
      pageMarginRight: 10,
      breaks: 'auto',
      header: 'none',
      footer: 'none',
      spacingSystem: 14,
      spacingStaff: 11,
      minLastJustification: 0.6,
      svgViewBox: false,
    });
    if (!toolkit.loadData(this.mei)) throw new Error('This score could not be drawn.');
    this.page.innerHTML = toolkit.renderToSVG(1);
    const find = (ids: readonly string[] = []) => ids.map((id) => this.page.querySelector(`#${CSS.escape(id)}`)).filter((n) => n != null);
    this.noteheads = this.groups.map((g) => g.keys.map((k) => find(k.ids)));
    this.tied = this.groups.map((g) => g.keys.map((k) => find(k.tied)));
    this.measure();
    this.setMarks(this.marks);
    this.annotate(this.notes);
    this.setMarker(this.at);
  }

  private measure(): void {
    const origin = this.host.getBoundingClientRect();
    this.places = this.noteheads.map((keys) => {
      const heads = keys.flat().map((n) => n.querySelector('.notehead') ?? n);
      const first = keys.flat()[0];
      if (!first) return null;
      const boxes = heads.map((h) => h.getBoundingClientRect());
      const lines = [...first.closest('g.measure')!.querySelectorAll('g.staff')].map((s) => [...s.querySelectorAll(':scope > path')].map((p) => p.getBoundingClientRect()));
      const tops = lines.flat().map((b) => b.top);
      const bottoms = lines.flat().map((b) => b.bottom);
      const top = Math.min(...tops, ...boxes.map((b) => b.top));
      const stems = keys.flat().map((n) => (n.closest('g.beam') ?? n.closest('g.chord') ?? n).getBoundingClientRect().top);
      return {
        left: Math.min(...boxes.map((b) => b.left)) - origin.left,
        right: Math.max(...boxes.map((b) => b.right)) - origin.left,
        top: top - origin.top,
        bottom: Math.max(...bottoms, ...boxes.map((b) => b.bottom)) - origin.top,
        roof: Math.min(top, ...stems) - origin.top,
      };
    });
  }
}
