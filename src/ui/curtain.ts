import { byId } from './dom.ts';

/** The logo stays up for a moment, even if everything is there at once. */
const AT_LEAST_MS = 1300;
/** The page can be read without its own typefaces, so they are not waited for any longer than this. */
const FONTS_MS = 4000;
const LIFT_MS = 800;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ends the loading screen: the curtain goes up, and the logo flies to its place at the head of the page. */
export async function liftCurtain(): Promise<void> {
  await Promise.race([document.fonts.ready, wait(FONTS_MS)]);
  await wait(AT_LEAST_MS - (performance.now() - (performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0)));

  const { classList } = document.body;
  const [curtain, home] = [byId('curtain'), byId('home')];
  const logo = home.querySelector<SVGElement>('.logo')!;
  const hands = [...logo.querySelectorAll('line')];
  const large = logo.getBoundingClientRect();
  const angles = hands.map((h) => {
    const { a, b } = new DOMMatrix(getComputedStyle(h).transform);
    return (Math.atan2(b, a) * 180) / Math.PI;
  });
  classList.replace('loading', 'lifting');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await curtain.animate({ opacity: [1, 0] }, 300).finished;
  } else {
    const small = logo.getBoundingClientRect();
    const easing = 'cubic-bezier(0.7, 0, 0.2, 1)';
    logo.animate([{ transform: `translate(${large.left - small.left}px, ${large.top - small.top}px) scale(${large.height / small.height})` }, { transform: 'none' }], { duration: LIFT_MS, easing });
    // The hands run down clockwise to where they are in the logo.
    hands.forEach((h, i) => h.animate({ transform: [`rotate(${angles[i]! - 360}deg)`, 'rotate(0deg)'] }, { duration: LIFT_MS * 1.75, easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)' }));
    // The long stave makes way for the short one in the header.
    curtain.animate({ opacity: 0 }, { duration: LIFT_MS * 0.3, fill: 'forwards', pseudoElement: '::before' });
    home.animate({ opacity: 0, offset: 0 }, { duration: LIFT_MS * 0.4, delay: LIFT_MS * 0.6, fill: 'backwards', pseudoElement: '::before' });
    // The header is as yellow as the curtain, so it stops there and then lets the words through.
    const up = `translateY(${document.querySelector('.cover')!.getBoundingClientRect().bottom - innerHeight}px)`;
    await curtain.animate({ transform: ['none', up] }, { duration: LIFT_MS, easing, fill: 'forwards' }).finished;
    await curtain.animate({ opacity: [1, 0] }, 200).finished;
  }
  classList.remove('lifting');
}
