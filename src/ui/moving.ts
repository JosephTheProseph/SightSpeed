import { bringIn } from '../account/sync.ts';
import { hasLuggage, pack, unpack } from '../luggage.ts';
import { allTests, loadSettings, saveSettings, type Settings } from '../store.ts';
import { el } from './dom.ts';
import { tests } from './words.ts';

/** Where the site is. It used to be an artifact on claude.ai, which has a store of its own. */
const HOME = 'https://josephtheproseph.github.io/SightSpeed/';

/** On claude.ai, says that the site has moved. The link takes the player's tests and settings along. */
export function sendHome(notice: HTMLElement, settings: Settings): void {
  if (!('claude' in globalThis)) return;
  const link = notice.querySelector('a')!;
  const load = () => (link.href = HOME + pack({ tests: allTests(), settings }));
  load();
  // By the time somebody goes there, they may have played some more.
  for (const event of ['pointerenter', 'focus']) link.addEventListener(event, load);
  notice.hidden = false;
  // Nothing there opens a file of the page itself.
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.credit a')) a.href = HOME + a.getAttribute('href');
}

/** Takes in what a player has brought along from the old address, if they say so. */
export async function takeIn(): Promise<void> {
  if (!hasLuggage(location.hash)) return;
  const luggage = unpack(location.hash);
  // Out of the address with it, or a bookmark would bring it all again.
  history.replaceState(null, '', location.pathname + location.search);
  if (!luggage) {
    await ask('Your tests didn’t arrive in one piece', 'Go back to the old page and follow the link there once more.', 'OK');
    return;
  }
  const here = allTests();
  const known = new Set(here.map((t) => t.at));
  const fresh = luggage.tests.filter((t) => !known.has(t.at));
  if (fresh.length) {
    const count = tests(fresh.length);
    if (!(await ask(`Add your ${count} from the old page?`, 'They will be on the Stats page here, with your weak keys and intervals. The old page keeps them as well.', `Add ${count}`, 'Not now'))) return;
    bringIn(fresh);
    history.replaceState(null, '', '#stats');
  }
  if (!here.length) saveSettings({ ...loadSettings(), ...luggage.settings });
}

function ask(title: string, text: string, yes: string, no?: string): Promise<boolean> {
  const dialog = el(
    'dialog',
    { 'aria-labelledby': 'ask-title' },
    el('h2', { id: 'ask-title' }, title),
    el('p', {}, text),
    el('div', { class: 'row end' }, ...(no ? [el('button', { class: 'quiet', type: 'button', click: () => dialog.close() }, no)] : []), el('button', { class: 'primary', type: 'button', autofocus: true, click: () => dialog.close('yes') }, yes)),
  );
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) =>
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    }),
  );
}
