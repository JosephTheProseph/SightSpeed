import { allTests, dropTests, hasTest, mergeTests, type Test } from '../store.ts';

/**
 * Keeps a player's tests the same in this browser and in their account. The page itself only ever goes by the browser, so
 * it works just as well without a connection, and what was missed is made up for later.
 */

/** A test as it came from the account, with the time it was saved there, in milliseconds. */
export interface SavedTest {
  test: Test;
  savedAt: number;
  /** The browser it was played in. */
  from: string;
}

/** A player's account, wherever it is kept. */
export interface Remote {
  /** Changes whenever the player deletes their progress. */
  lastCleared(): Promise<string | null>;
  /** Deletes every test, and only then says so with `token`. */
  clear(token: string): Promise<void>;
  send(tests: readonly Test[], from: string): Promise<void>;
  /** Every test saved after this time, oldest first. */
  since(time: number): Promise<SavedTest[]>;
}

/** What this browser knows about the account that its tests belong to. */
interface Link {
  uid: string;
  /** Names this browser, so that it knows its own tests again. */
  device: string;
  /** Everything saved up to this time has arrived. */
  cursor: number;
  /** Ids of tests the account doesn't have yet. */
  waiting: string[];
  /** See Remote.lastCleared. */
  cleared: string | null;
  /** Set while the account still has to hear that the player deleted their progress. */
  clearing: string | null;
}

const LINK = 'sightspeed.account.v1';
/** Tests to send at once. Firestore takes 500 in a batch, but no more than 10 MB. */
const BATCH = 50;
/** Looks back this far beyond the cursor, in case a test was saved at the same moment as the last one that arrived. */
const OVERLAP = 60_000;

function link(): Link | null {
  try {
    return JSON.parse(localStorage.getItem(LINK) ?? 'null') as Link | null;
  } catch {
    return null;
  }
}

/** Always goes by what is stored at this moment, because a test may have ended, or another tab been busy, in the meantime. */
function change(uid: string, by: (link: Link) => Partial<Link>): void {
  const now = link();
  if (now?.uid === uid) localStorage.setItem(LINK, JSON.stringify({ ...now, ...by(now) }));
}

/** Tests that have been added up have no time of their own, so their number is part of the name. */
export const idOf = (t: Test): string => (t.result ? t.at : `${t.at}~${t.intervals?.tests ?? 0}`);

/** The account this browser's tests belong to, if any. */
export const owner = (): string | null => link()?.uid ?? null;
export const waiting = (): number => link()?.waiting.length ?? 0;

/** From now on the tests in this browser belong to this account, and so do all that are there already. */
export function connect(uid: string): void {
  localStorage.setItem(LINK, JSON.stringify({ uid, device: crypto.randomUUID(), cursor: 0, waiting: allTests().map(idOf), cleared: null, clearing: null } satisfies Link));
}

/** The tests in this browser belong to nobody again. */
export const disconnect = (): void => localStorage.removeItem(LINK);

/** To be called just before a test is stored, or it could be forgotten if the page is closed in between. */
export function expect(at: string): void {
  const now = link();
  if (now) change(now.uid, (l) => ({ waiting: [...l.waiting, at] }));
}

/** Adds tests that came from neither this browser nor the account, such as a log that is carried over from another address. */
export function bringIn(tests: readonly Test[]): boolean {
  for (const t of tests) if (!hasTest(t)) expect(idOf(t));
  return mergeTests(tests);
}

/** To be called when the player has deleted their progress in this browser. */
export function forget(): void {
  const now = link();
  if (now) change(now.uid, () => ({ waiting: [], clearing: crypto.randomUUID() }));
}

/** Brings the browser and the account up to date with each other. Says whether anything changed in the browser. */
export async function sync(uid: string, remote: Remote): Promise<boolean> {
  let changed = false;
  const mine = () => {
    const now = link();
    return now?.uid === uid ? now : null;
  };

  const clearing = mine()?.clearing;
  if (clearing) {
    await remote.clear(clearing);
    change(uid, (l) => ({ cleared: clearing, clearing: l.clearing === clearing ? null : l.clearing }));
  }

  const cleared = await remote.lastCleared();
  const before = mine();
  if (!before) return changed;
  if (cleared !== before.cleared) {
    // Deleted from another browser. Tests the account has never seen were not meant by that.
    const keep = new Set(before.waiting);
    changed = dropTests((t) => !keep.has(idOf(t)));
    change(uid, () => ({ cleared, cursor: 0 }));
  }

  for (let ids: string[]; (ids = mine()?.waiting.slice(0, BATCH) ?? []).length; ) {
    const batch = new Set(ids);
    await remote.send(allTests().filter((t) => batch.has(idOf(t))), before.device);
    change(uid, (l) => ({ waiting: l.waiting.filter((id) => !batch.has(id)) }));
  }

  const { cursor } = mine() ?? before;
  const arrived = await remote.since(Math.max(0, cursor - OVERLAP));
  const now = mine();
  // If the player deleted their progress just now, these are on their way out. The next time round sees to it.
  if (!now || now.clearing || !arrived.length) return changed;
  const news = arrived.filter((s) => s.from !== now.device && (s.test.result || s.savedAt > cursor)).map((s) => s.test);
  changed = mergeTests(news) || changed;
  change(uid, () => ({ cursor: Math.max(cursor, ...arrived.map((s) => s.savedAt)) }));
  return changed;
}
