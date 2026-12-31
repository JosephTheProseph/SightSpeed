const SPIN_MS = 1600;
/** From one spin to the next, however often it is clicked. */
const COOLDOWN_MS = 3000;

/** Something to find: a click on the watch in the logo sends its hands spinning. */
export function spinOnClick(logo: Element): void {
  let rested = 0;
  logo.querySelector('.watch')!.addEventListener('click', () => {
    if (performance.now() < rested || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    rested = performance.now() + COOLDOWN_MS;
    spin(logo.querySelector('.long')!, 5);
    spin(logo.querySelector('.short')!, 1);
  });
}

/** Winds a hand up a little, lets it go for a number of whole turns, and lets it swing to rest where it was. */
function spin(hand: Element, turns: number): void {
  const round = turns * 360;
  hand.animate(
    [
      { transform: 'rotate(0deg)', easing: 'ease-out' },
      { transform: 'rotate(-25deg)', easing: 'cubic-bezier(0.35, 0, 0.25, 1)', offset: 0.13 },
      { transform: `rotate(${round + 14}deg)`, easing: 'ease-in-out', offset: 0.82 },
      { transform: `rotate(${round - 4}deg)`, easing: 'ease-in-out', offset: 0.92 },
      { transform: `rotate(${round}deg)` },
    ],
    // On top of where the hand is, because the long one shows the seconds during a test.
    { duration: SPIN_MS, composite: 'add' },
  );
}
