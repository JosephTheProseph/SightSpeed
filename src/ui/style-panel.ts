import { el } from './dom.ts';
import { engrave } from './engraver.ts';
import { SAMPLE, STYLES } from './styles.ts';

/** Shows the same few notes in every house style. Picking one leaves the panel open, so that styles can be compared. */
export function stylePanel(panel: HTMLElement, button: HTMLElement, current: () => string, pick: (style: string) => void): void {
  const cards = STYLES.map((s) => {
    const sample = el('span', { class: 'sample', 'data-style': s.id, 'aria-hidden': 'true' });
    const card = el('button', { type: 'button', class: 'style', click: () => choose(s.id) }, sample, el('b', {}, s.name), el('span', { class: 'about' }, s.about));
    return { style: s, sample, card };
  });
  const mark = () => cards.forEach(({ style, card }) => card.setAttribute('aria-pressed', String(style.id === current())));
  const choose = (id: string) => {
    pick(id);
    mark();
  };
  panel.append(...cards.map((c) => c.card));

  let drawn = false;
  button.addEventListener('click', async () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    mark();
    if (panel.hidden || drawn) return;
    drawn = true;
    for (const { style, sample } of cards) {
      // A style whose font can't be fetched is still listed, just without its picture.
      const picture = await engrave(SAMPLE, style, { staff: 30 * (style.size ?? 1), width: 400, options: { adjustPageWidth: true, pageMarginTop: 20, pageMarginBottom: 20, pageMarginLeft: 0, pageMarginRight: 0 } }).catch(() => null);
      if (picture) sample.innerHTML = picture;
      else drawn = false;
    }
  });
}
