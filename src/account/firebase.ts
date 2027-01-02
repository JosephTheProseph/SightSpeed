import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  deleteUser,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  OAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, limit, orderBy, query, serverTimestamp, setDoc, startAfter, Timestamp, where, writeBatch, type QueryDocumentSnapshot, type QuerySnapshot } from 'firebase/firestore/lite';
import type { Test } from '../store.ts';
import { config, EMULATOR, type Provider } from './config.ts';
import { idOf, type Remote, type SavedTest } from './sync.ts';

/** Everything that knows about Firebase. It is loaded only for those who sign in. */

const app = initializeApp(config!);
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence], popupRedirectResolver: browserPopupRedirectResolver });
const db = getFirestore(app);
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

const PAGE = 200;

function providerOf(name: Provider) {
  const provider = name === 'google' ? new GoogleAuthProvider() : new OAuthProvider(`${name}.com`);
  // Otherwise whoever shares a computer is signed in to the account that was used last, without being asked.
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export const onUser = (tell: (user: User | null) => void): void => void onAuthStateChanged(auth, tell);
export const signIn = async (name: Provider): Promise<User> => (await signInWithPopup(auth, providerOf(name))).user;
export const leave = (): Promise<void> => signOut(auth);

/** Deletes a player's tests and then their account. Asks them to sign in once more first, since it can't be undone. */
export async function deleteAccount(user: User): Promise<void> {
  const name = user.providerData[0]?.providerId.replace('.com', '') as Provider;
  await reauthenticateWithPopup(user, providerOf(name));
  const remote = remoteOf(user.uid);
  await remote.clear('deleted');
  await deleteDoc(doc(db, 'users', user.uid));
  await deleteUser(user);
}

/** users/{uid} says when progress was last deleted, and users/{uid}/tests holds one document for each test. */
export function remoteOf(uid: string): Remote {
  const player = doc(db, 'users', uid);
  const tests = collection(player, 'tests');
  return {
    async lastCleared() {
      return ((await getDoc(player)).get('cleared') as string | undefined) ?? null;
    },
    async clear(token) {
      for (;;) {
        const { docs } = await getDocs(query(tests, limit(PAGE)));
        if (!docs.length) break;
        const batch = writeBatch(db);
        for (const d of docs) batch.delete(d.ref);
        await batch.commit();
      }
      await setDoc(player, { cleared: token });
    },
    async send(all, from) {
      const batch = writeBatch(db);
      // Firestore has no lists within lists, which the intervals are made of, so a test travels as text.
      for (const t of all) batch.set(doc(tests, idOf(t)), { test: JSON.stringify(t), from, savedAt: serverTimestamp() });
      await batch.commit();
    },
    async since(time) {
      const found: SavedTest[] = [];
      for (let last: QueryDocumentSnapshot | null = null; ; ) {
        const { docs }: QuerySnapshot = await getDocs(query(tests, where('savedAt', '>', Timestamp.fromMillis(time)), orderBy('savedAt'), ...(last ? [startAfter(last)] : []), limit(PAGE)));
        for (const d of docs) found.push({ test: JSON.parse(d.get('test') as string) as Test, from: d.get('from') as string, savedAt: (d.get('savedAt') as Timestamp).toMillis() });
        if (docs.length < PAGE) return found;
        last = docs.at(-1)!;
      }
    },
  };
}
