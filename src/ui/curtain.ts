import { byId } from './dom.ts';

/** The logo stays up for a moment, even if everything is there at once. */
const AT_LEAST_MS = 1300;
/** The page can be read without its own typefaces, so they are not waited for any longer than this. */
const FONTS_MS = 4000;
const LIFT_MS = 800;
/** The hands take a little longer than the logo to come to rest. */
const REST_MS = LIFT_MS * 1.75;

let isUp: () => void;
/** Keeps until the curtain is out of the way. */
export const curtainUp = new Promise<void>((resolve) => (isUp = resolve));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The start of the next frame that the page is on time for. */
async function nextFrame(): Promise<void> {
  // After a long piece of work, the first few frames can still be those that were due while it went on.
  for (let i = 0; i < 10; i++) if (performance.now() - (await new Promise(requestAnimationFrame)) < 34) return;
}

/** Ends the loading screen: the curtain goes up, and the logo flies to its place at the head of the page. */
export async function liftCurtain(): Promise<void> {
  await Promise.race([document.fonts.ready, wait(FONTS_MS)]);
  await wait(AT_LEAST_MS - (performance.now() - (performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0)));
  // The hands turn by themselves, even while the page is busy drawing the score. But the page only knows where they were
  // before it began to draw. If it took over from there, they would jump back.
  await nextFrame();

  const { classList } = document.body;
  if (!classList.contains('loading')) return;
  const [curtain, home] = [byId('curtain'), byId('home')];
  const logo = home.querySelector<SVGElement>('.logo')!;
  const large = logo.getBoundingClientRect();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still) for (const hand of logo.querySelectorAll('line')) runDown(hand);
  classList.replace('loading', 'lifting');
  if (still) {
    await curtain.animate({ opacity: [1, 0] }, 300).finished;
  } else {
    const small = logo.getBoundingClientRect();
    const easing = 'cubic-bezier(0.7, 0, 0.2, 1)';
    logo.animate([{ transform: `translate(${large.left - small.left}px, ${large.top - small.top}px) scale(${large.height / small.height})` }, { transform: 'none' }], { duration: LIFT_MS, easing });
    // The long stave makes way for the short one in the header.
    curtain.animate({ opacity: 0 }, { duration: LIFT_MS * 0.3, fill: 'forwards', pseudoElement: '::before' });
    home.animate({ opacity: 0, offset: 0 }, { duration: LIFT_MS * 0.4, delay: LIFT_MS * 0.6, fill: 'backwards', pseudoElement: '::before' });
    // The header is as yellow as the curtain, so it stops there and then lets the words through.
    const up = `translateY(${document.querySelector('.cover')!.getBoundingClientRect().bottom - innerHeight}px)`;
    await curtain.animate({ transform: ['none', up] }, { duration: LIFT_MS, easing, fill: 'forwards' }).finished;
    await curtain.animate({ opacity: [1, 0] }, 200).finished;
  }
  classList.remove('lifting');
  isUp();
}

/** Lets a spinning hand go on from where it is, at the speed that it has, and come to rest where it is in the logo. */
function runDown(hand: Element): void {
  const [spin] = hand.getAnimations();
  const { progress, duration } = spin!.effect!.getComputedTiming();
  const from = progress! * 360;
  /** How far it would get at this speed. It has to go a good part of that, or it would seem to run into something. */
  const reach = (REST_MS / Number(duration)) * 360;
  const least = reach * 0.35;
  const way = least + ((((360 - from - least) % 360) + 360) % 360);
  const down = hand.animate({ transform: [`rotate(${from}deg)`, `rotate(${from + way}deg)`] }, { duration: REST_MS, easing: `cubic-bezier(0.3, ${(0.3 * reach) / way}, 0.6, 1)` });
  // Not when the browser gets round to it, but from the moment that was looked at.
  down.startTime = spin!.timeline!.currentTime;
}
