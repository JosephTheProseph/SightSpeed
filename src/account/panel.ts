import { byId, el, svg } from '../ui/dom.ts';
import { tests } from '../ui/words.ts';
import { Account, AccountError } from './account.ts';
import { PROVIDERS, type Provider } from './config.ts';

const mark = (size: number, ...paths: [d: string, fill: string][]) => svg('svg', { viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' }, ...paths.map(([d, fill]) => svg('path', { d, fill })));

const BUTTONS: Record<Provider, { name: string; logo: () => Node }> = {
  google: {
    name: 'Google',
    logo: () =>
      mark(
        48,
        ['M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z', '#ea4335'],
        ['M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z', '#4285f4'],
        ['M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z', '#fbbc05'],
        ['M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z', '#34a853'],
      ),
  },
  microsoft: { name: 'Microsoft', logo: () => mark(21, ['M0 0h10v10H0z', '#f25022'], ['M11 0h10v10H11z', '#7fba00'], ['M0 11h10v10H0z', '#00a4ef'], ['M11 11h10v10H11z', '#ffb900']) },
};

/** The button in the header, and the window it opens. Neither shows where there is no sign-in. */
export function accountPanel(account: Account): void {
  const button = byId<HTMLButtonElement>('account-button');
  const dialog = byId<HTMLDialogElement>('account');
  let problem = '';
  let busy = false;
  let deleting = false;

  const close = () => el('button', { class: 'quiet', type: 'button', click: () => dialog.close() }, 'Close');

  /** Runs what a button asks for. The others wait until it is done. */
  const run = (job: () => Promise<unknown>) => async () => {
    problem = '';
    busy = true;
    draw();
    try {
      await job();
      deleting = false;
    } catch (e) {
      problem = e instanceof AccountError ? e.message : 'Something went wrong. Try again.';
    }
    busy = false;
    draw();
  };

  const signedOut = () => [
    el('h2', { id: 'account-title' }, 'Sign in to keep your progress'),
    el('p', {}, 'Your tests and stats are then saved to your account and follow you to any computer. Tests you have already done here come along. You can go on playing without an account.'),
    el('div', { class: 'providers' }, ...PROVIDERS.map((p) => el('button', { class: 'provider', type: 'button', disabled: busy, click: run(() => account.signIn(p)) }, BUTTONS[p].logo(), `Continue with ${BUTTONS[p].name}`))),
  ];

  const signedIn = () => {
    const { waiting, state, user } = account;
    const saved = state === 'busy' ? 'Saving your tests…' : waiting ? `${tests(waiting)} still to be saved. That happens by itself once there is a connection.` : state === 'failed' ? 'Your account can’t be reached right now.' : 'All your tests are saved to your account.';
    return [
      el('h2', { id: 'account-title' }, user?.displayName || 'Your account'),
      ...(user?.email ? [el('p', {}, user.email)] : []),
      el('p', { role: 'status' }, saved),
      el('p', { class: 'note' }, 'Signing out takes your tests off this computer. They come back when you sign in again.'),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'primary', type: 'button', disabled: busy || !user, click: run(() => account.signOut()) }, 'Sign out'),
        el('button', { class: 'quiet', type: 'button', disabled: busy || !user, click: () => ask(true) }, 'Delete account'),
      ),
    ];
  };

  const sure = () => [
    el('h2', { id: 'account-title' }, 'Are you sure you want to delete your account?'),
    el('p', {}, 'Your account and all the tests saved in it will be gone for good. The tests on this computer stay until you delete them on the Stats page.'),
    el('p', { class: 'note' }, 'You will be asked to sign in once more, to make sure it is you.'),
    el(
      'div',
      { class: 'row' },
      el('button', { class: 'quiet', type: 'button', autofocus: true, disabled: busy, click: () => ask(false) }, 'Keep my account'),
      el('button', { class: 'danger', type: 'button', disabled: busy, click: run(() => account.remove()) }, 'Delete account'),
    ),
  ];

  function ask(now: boolean): void {
    deleting = now;
    problem = '';
    draw();
  }

  function draw(): void {
    const isIn = account.user != null || account.isOwned;
    byId('account-label').textContent = isIn ? 'Account' : 'Sign in';
    if (!dialog.open) return;
    // Someone whose sign-in has run out still owns the tests here, but has to sign in again to save any more.
    const body = deleting && account.user ? sure() : account.user || (isIn && !account.ready) ? signedIn() : signedOut();
    dialog.replaceChildren(
      ...body,
      ...(problem ? [el('p', { class: 'problem', role: 'alert' }, problem)] : []),
      el('div', { class: 'row foot' }, el('a', { href: 'privacy.html', target: '_blank' }, 'What is saved, and where'), close()),
    );
  }

  account.onChange = draw;
  button.hidden = !Account.exists;
  button.addEventListener('click', () => {
    problem = '';
    deleting = false;
    dialog.showModal();
    draw();
    void account.load().then(draw, () => {
      problem = 'Sign-in could not be loaded. Check your connection and try again.';
      draw();
    });
  });
  draw();
}
