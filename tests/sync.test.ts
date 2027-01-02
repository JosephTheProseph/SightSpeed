import { beforeEach, expect, test, vi } from 'vitest';
import type { Remote, SavedTest } from '../src/account/sync.ts';
import type { Test } from '../src/store.ts';

/** Two browsers of the same player. `at` says whose storage the app sees. */
const browsers = { laptop: new Map<string, string>(), phone: new Map<string, string>() };
let here = browsers.laptop;
vi.stubGlobal('innerWidth', 1440);
vi.stubGlobal('localStorage', {
  getItem: (key: string) => here.get(key) ?? null,
  setItem: (key: string, value: string) => void here.set(key, value),
  removeItem: (key: string) => void here.delete(key),
});
const store = await import('../src/store.ts');
const account = await import('../src/account/sync.ts');

/** An account on a server whose clock goes on by a second with everything it is asked. */
class Server implements Remote {
  tests = new Map<string, SavedTest>();
  cleared: string | null = null;
  time = 0;
  offline = false;
  sent = 0;
  private tick() {
    if (this.offline) throw new Error('offline');
    return (this.time += 1000);
  }
  async lastCleared() {
    this.tick();
    return this.cleared;
  }
  async clear(token: string) {
    this.tick();
    this.tests.clear();
    this.cleared = token;
  }
  async send(tests: readonly Test[], from: string) {
    const savedAt = this.tick();
    this.sent += tests.length;
    for (const t of tests) this.tests.set(account.idOf(t), { test: JSON.parse(JSON.stringify(t)) as Test, from, savedAt });
  }
  async since(time: number) {
    this.tick();
    return [...this.tests.values()].filter((t) => t.savedAt > time).sort((a, b) => a.savedAt - b.savedAt);
  }
}

let server: Server;
const at = (n: number) => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
function play(n: number) {
  account.expect(at(n));
  store.addResult({ mode: 'speed', level: 3, excerpt: null, at: at(n), seconds: 30, npm: n, accuracy: 96, tempo: null, dynamics: null, total: null });
  store.addSteps(at(n), []);
  store.addIntervals(at(n), { melodic: { '1,2': [1, 1] }, harmonic: {} });
}
const go = (name: keyof typeof browsers) => void (here = browsers[name]);
const played = () => store.allResults().map((r) => r.npm);
const intervals = () => store.pastIntervals().reduce((sum, e) => sum + e.tests, 0);
const sync = () => account.sync('joe', server);

beforeEach(() => {
  browsers.laptop.clear();
  browsers.phone.clear();
  go('laptop');
  server = new Server();
});

/** The player has tests 1 and 3 on the laptop and 2 on the phone, and signs in on both. */
async function both() {
  play(1);
  play(3);
  account.connect('joe');
  await sync();
  go('phone');
  play(2);
  account.connect('joe');
  await sync();
  go('laptop');
  await sync();
}

test('tests from before signing in come along, and both browsers end up with all of them in order', async () => {
  await both();
  for (const name of ['laptop', 'phone'] as const) {
    go(name);
    expect(played()).toEqual([1, 2, 3]);
    expect(store.pastSteps()).toHaveLength(3);
    expect(intervals()).toBe(3);
    expect(account.waiting()).toBe(0);
  }
});

test('nothing is sent or counted twice', async () => {
  await both();
  for (let i = 0; i < 3; i++) expect(await sync()).toBe(false);
  expect(server.sent).toBe(3);
  expect(intervals()).toBe(3);
});

test('a test without a connection waits for the next time', async () => {
  await both();
  server.offline = true;
  play(4);
  await expect(sync()).rejects.toThrow('offline');
  expect(played()).toEqual([1, 2, 3, 4]);
  expect(account.waiting()).toBe(1);
  server.offline = false;
  await sync();
  go('phone');
  expect(await sync()).toBe(true);
  expect(played()).toEqual([1, 2, 3, 4]);
});

test('deleting progress deletes it everywhere, except what the account had not seen', async () => {
  await both();
  go('phone');
  play(5);
  go('laptop');
  store.deleteProgress();
  account.forget();
  await sync();
  expect(server.tests.size).toBe(0);
  go('phone');
  expect(await sync()).toBe(true);
  expect(played()).toEqual([5]);
  go('laptop');
  await sync();
  expect(played()).toEqual([5]);
});

test('deleting progress without a connection is made up for, and keeps what was played since', async () => {
  await both();
  server.offline = true;
  store.deleteProgress();
  account.forget();
  await expect(sync()).rejects.toThrow('offline');
  play(6);
  server.offline = false;
  await sync();
  expect(played()).toEqual([6]);
  go('phone');
  await sync();
  expect(played()).toEqual([6]);
});

test('a log too long to keep test by test arrives whole in another browser', async () => {
  for (let n = 1; n <= 1010; n++) play(n);
  account.connect('joe');
  await sync();
  go('phone');
  account.connect('joe');
  await sync();
  await sync();
  expect(played()).toHaveLength(1010);
  expect(intervals()).toBe(1010);
});

test('signing in to another account keeps the tests out of it once the browser has been cleared', async () => {
  await both();
  store.deleteProgress();
  account.disconnect();
  account.connect('ann');
  const hers = new Server();
  await account.sync('ann', hers);
  expect(hers.tests.size).toBe(0);
  // A late answer for the first account changes nothing.
  await sync();
  expect(played()).toEqual([]);
});

test('a log brought in from elsewhere by somebody who is signed in reaches the account too', async () => {
  await both();
  const log = store.allTests();
  go('phone');
  const extra = { ...log[0]!, at: at(9), result: { ...log[0]!.result!, at: at(9), npm: 9 }, intervals: undefined };
  expect(account.bringIn([...log, extra])).toBe(true);
  expect(account.waiting()).toBe(1);
  await sync();
  go('laptop');
  await sync();
  expect(played()).toEqual([1, 2, 3, 9]);
});
