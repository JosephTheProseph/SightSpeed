/**
 * Where accounts are kept: a Firebase project. None of this is secret, since every visitor's browser needs it. What keeps
 * one player's tests from another is firebase/firestore.rules.
 */
export interface Config {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

/** The accounts a player can sign in with. Each has to be switched on in the Firebase console as well. */
export type Provider = 'google' | 'microsoft';

/** Null until there is a project. The page then has no sign-in at all. */
const CONFIG: Config | null = null;
export const PROVIDERS: readonly Provider[] = ['google'];

/** The addresses that sign-in works at. It can't work on claude.ai, which lets no page talk to another service. */
const SITES = ['josephtheproseph.github.io'];

/** `npm run dev -- --mode emulator` goes by the emulators on this computer instead. See the README. */
export const EMULATOR = import.meta.env.MODE === 'emulator';
export const config: Config | null = EMULATOR
  ? { apiKey: 'demo', authDomain: 'demo-sightspeed.firebaseapp.com', projectId: 'demo-sightspeed', appId: 'demo' }
  : SITES.includes(location.hostname)
    ? CONFIG
    : null;
