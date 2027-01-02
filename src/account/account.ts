import { deleteProgress, type Test } from '../store.ts';
import { config, type Provider } from './config.ts';
import { bringIn, connect, disconnect, expect, forget, owner, sync, waiting } from './sync.ts';

/** `User` and the rest of Firebase arrive only when they are needed, since most of the page does without. */
type Firebase = typeof import('./firebase.ts');
type User = Parameters<Firebase['deleteAccount']>[0];

/** What a player can be told went wrong. */
export class AccountError extends Error {}

/** Coming back to the page brings in tests from elsewhere, but not more often than this. */
const PAUSE = 60_000;
const OFFLINE = 'There is no connection to your account right now. Try again in a moment.';

const MESSAGES: Record<string, string> = {
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this page and try again.',
  'auth/account-exists-with-different-credential': 'You have signed in with this email address before, through another kind of account. Choose that one.',
  'auth/network-request-failed': OFFLINE,
  'auth/user-mismatch': 'That is a different account. Choose the one you want to delete.',
};
const CANCELLED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'];

const codeOf = (e: unknown) => (e as { code?: string } | null)?.code ?? '';
const isCancelled = (e: unknown) => CANCELLED.includes(codeOf(e));

/** One tab at a time, or the same test could be counted twice. */
const alone = <T>(job: () => Promise<T>): Promise<T> => (navigator.locks ? (navigator.locks.request('sightspeed.account', job) as Promise<T>) : job());

/** The player's account. Without one everything works as before, and stays in this browser. */
export class Account {
  static readonly exists = config != null;
  user: User | null = null;
  state: 'idle' | 'busy' | 'failed' = 'idle';
  /** Called when there is something new to show about the account. */
  onChange: () => void = () => {};
  /** Called when tests have come in from elsewhere, or went away because they were deleted there. */
  onTests: () => void = () => {};
  /** Called when the tests have left this browser because the player signed out. */
  onLeave: () => void = () => {};

  /** Whether it is known by now if somebody is signed in. */
  ready = false;

  private loading: Promise<Firebase> | null = null;
  /** Why the account that was just chosen can't be used. */
  private refused: AccountError | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private syncedAt = 0;

  /** Whether the tests in this browser belong to an account, even if it has not been reached yet. */
  get isOwned(): boolean {
    return owner() != null;
  }

  get waiting(): number {
    return waiting();
  }

  /** Signs in whoever was signed in the last time. */
  resume(): void {
    if (!Account.exists) return;
    if (owner()) void this.load().catch(() => this.show('failed'));
    addEventListener('online', () => void this.reach());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - this.syncedAt > PAUSE) void this.reach();
    });
  }

  /** Tries again after a time without a connection, perhaps since before the page was opened. */
  private async reach(): Promise<void> {
    if (!owner()) return;
    await this.load().catch(() => {});
    await this.update();
  }

  /** To be called early, because a browser only lets a window open straight after a click. */
  load(): Promise<Firebase> {
    return (this.loading ??= (async () => {
      const firebase = await import('./firebase.ts');
      firebase.onUser((user) => void alone(() => this.greet(firebase, user)).then(() => this.update()));
      return firebase;
    })().catch((e: unknown) => {
      this.loading = null;
      throw e;
    }));
  }

  /** Returns false if the player thought better of it. */
  async signIn(provider: Provider): Promise<boolean> {
    return this.attempt(async () => {
      const firebase = await this.load();
      this.refused = null;
      const user = await firebase.signIn(provider);
      await alone(() => this.greet(firebase, user));
      if (this.refused) throw this.refused;
      this.update();
    });
  }

  /** Takes the tests out of this browser once the account has them all, for the next person at this computer. */
  async signOut(): Promise<void> {
    await this.attempt(async () => {
      await this.update();
      if (waiting() || this.state === 'failed') throw new AccountError(`${OFFLINE} Some of your tests are not in your account yet, so signing out now would lose them.`);
      const firebase = await this.load();
      await alone(async () => {
        deleteProgress();
        disconnect();
        await firebase.leave();
      });
      this.onLeave();
    });
  }

  /** Deletes the account and everything in it. The tests stay in this browser. */
  async remove(): Promise<boolean> {
    return this.attempt(async () => {
      const { user } = this;
      if (!user) throw new AccountError(OFFLINE);
      const firebase = await this.load();
      await alone(async () => {
        await firebase.deleteAccount(user);
        disconnect();
      });
    });
  }

  /** To be called just before a finished test is stored. */
  expect(at: string): void {
    if (Account.exists) expect(at);
  }

  /** Adds tests from somewhere else, and saves them to the account if there is one. */
  bringIn(tests: readonly Test[]): void {
    if (bringIn(tests)) this.onTests();
    void this.update();
  }

  /** To be called when the player has deleted their progress. */
  forget(): void {
    if (!Account.exists) return;
    forget();
    void this.update();
  }

  /** Brings the browser and the account up to date with each other. */
  update(): Promise<void> {
    if (!this.user || owner() !== this.user.uid) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = (async () => {
      this.show('busy');
      try {
        do {
          this.again = false;
          const { user } = this;
          if (!user) break;
          const firebase = await this.load();
          if (await alone(() => sync(user.uid, firebase.remoteOf(user.uid)))) this.onTests();
        } while (this.again);
        this.syncedAt = Date.now();
        this.state = 'idle';
      } catch (e) {
        console.warn('Could not reach the account', e);
        this.state = 'failed';
      }
      this.running = null;
      this.onChange();
    })());
  }

  /** Somebody has signed in or out, here or in another tab. */
  private async greet(firebase: Firebase, user: User | null): Promise<void> {
    if (user && owner() !== user.uid) {
      if (waiting()) {
        this.refused = new AccountError('Tests from another account are still waiting here to be saved. Sign in to that account first.');
        this.user = null;
        await firebase.leave();
        return this.onChange();
      }
      // What is left of somebody else's tests is safe in their own account.
      const others = owner() != null;
      if (others) deleteProgress();
      connect(user.uid);
      if (others) this.onLeave();
    }
    this.user = user;
    this.ready = true;
    this.onChange();
  }

  private show(state: Account['state']): void {
    this.state = state;
    this.onChange();
  }

  private async attempt(job: () => Promise<void>): Promise<boolean> {
    try {
      await job();
      return true;
    } catch (e) {
      if (isCancelled(e)) return false;
      if (e instanceof AccountError) throw e;
      console.warn('The account said no', e);
      throw new AccountError(MESSAGES[codeOf(e)] ?? 'That did not work. Check your connection and try again.');
    }
  }
}
