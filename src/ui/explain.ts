/** How close to the edge of the window a pop-up may get, in pixels. */
const MARGIN = 12;

/**
 * A symbol that explains something in a pop-up, which follows it in the page. It shows while the pointer is on either of the two.
 * A click on the symbol keeps it open, until the next click on the symbol or anywhere else. Returns a way to close it.
 */
export function explain(symbol: HTMLElement, popUp: HTMLElement): () => void {
  const both = symbol.parentElement!;
  let kept = false;

  function show(open: boolean, keep = false): void {
    kept = keep;
    symbol.setAttribute('aria-expanded', String(open));
    if (popUp.hidden === !open) return;
    popUp.hidden = !open;
    if (!open) return;
    // It is centred on the symbol, unless that would take it out of the window.
    popUp.style.setProperty('--shift', '0px');
    const { left, right } = popUp.getBoundingClientRect();
    popUp.style.setProperty('--shift', `${Math.min(0, document.documentElement.clientWidth - MARGIN - right) + Math.max(0, MARGIN - left)}px`);
  }

  // A finger has nothing to hover with, so it can only tap.
  both.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'touch') show(true, kept);
  });
  both.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch' && !kept) show(false);
  });
  symbol.addEventListener('click', () => {
    show(!kept, !kept);
    // After a click, the space bar goes back to what it does for the player.
    if (!symbol.matches(':focus-visible')) symbol.blur();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!both.contains(e.target as Node)) show(false);
  });
  both.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !both.contains(e.relatedTarget as Node)) show(false);
  });
  // Escape closes what is on top, so it does nothing else then.
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || popUp.hidden) return;
      e.stopPropagation();
      show(false);
    },
    true,
  );
  return () => show(false);
}
