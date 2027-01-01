/** How far it swings to either side. */
const REACH = 26;

/** Lets a pendulum swing through the middle with every tick of a metronome. The `first` is that many seconds away. A `beat` of null stops it. */
export function swing(rod: Element, beat: number | null, first: number): void {
  for (const animation of rod.getAnimations()) animation.cancel();
  if (beat == null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const swinging = rod.animate([{ transform: `rotate(${-REACH}deg)` }, { transform: `rotate(${REACH}deg)` }], {
    duration: beat * 1000,
    delay: (first - beat / 2) * 1000,
    iterations: Infinity,
    direction: 'alternate',
    easing: 'ease-in-out',
  });
  // Otherwise it would only begin with the next picture on the screen, which can take a while on a busy page.
  swinging.startTime = performance.now();
}
