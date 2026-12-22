// The signed-in account of this device, as the page knows it: who it is (the session cookie is kept by Rust, in the operating system's
// credential store, see src-tauri/src/auth.rs and session_store.rs, and never comes here), the server calls made with the short token
// Rust hands out, and the sign-in steps the Account panel runs. One per app: every vault that syncs uses the same account.
import { readPref, writePref } from "../prefs";
import { type Api, createApi, type Tier } from "./neonApi";
import {
  appHttp,
  listDevices,
  requestToken,
  type Session,
  SessionExpired,
  savedSession,
  sendCode,
  signInWithCode,
  signOut,
  signOutOthers,
  tokenSource,
} from "./neonAuth";

let session: Session | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

function setSession(next: Session | null) {
  session = next;
  notify();
}

/** Asks Rust who is signed in, once, before the first render. */
export async function loadSession(): Promise<void> {
  setSession(await savedSession().catch(() => null));
}

export const getSession = (): Session | null => session;

/** For `useSyncExternalStore`: the panels follow a sign-in or a sign-out that the sync itself ran into (an expired session). */
export const subscribeSession = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const tokens = tokenSource(requestToken, () => setSession(null));
let current: Api | null = null;

/** The short token of this device's session, for the one call that goes to the website (the invitation mail). */
export const syncToken = () => tokens.token();

/** The server calls with this device's session. They throw `SessionExpired` when there is none. */
export function api(): Api {
  current ??= createApi(appHttp, tokens.token, tokens.forget);
  return current;
}

export const requestCode = sendCode;

// Kept over a restart: signing out is a choice, and a session that ended by itself is something to tell the person
const CHOSE_KEY = "graphene.signedOut";

/** Whether this device is signed out because the person did that here, and not because the session ended. */
export const choseSignOut = (): boolean => readPref(CHOSE_KEY) === "1";

export async function signIn(email: string, code: string): Promise<Tier> {
  const next = await signInWithCode(email, code);
  writePref(CHOSE_KEY, "");
  setSession(next);
  tokens.forget();
  return (await api().ensureProfile()).tier;
}

export async function leave(): Promise<void> {
  writePref(CHOSE_KEY, "1");
  setSession(null);
  tokens.forget();
  await signOut();
}

/** A call made with this device's session; a session the server does not accept any more signs this device out. */
async function asSession<T>(job: () => Promise<T>): Promise<T> {
  if (!session) throw new SessionExpired();
  try {
    return await job();
  } catch (err) {
    if (err instanceof SessionExpired) {
      setSession(null);
      tokens.forget();
    }
    throw err;
  }
}

/** The devices this account is signed in on (Account panel). */
export const devices = () => asSession(listDevices);

/** Signs every other device out of this account. */
export const leaveOthers = () => asSession(signOutOthers);

/** The account's plan and storage, read from the server (a plan is changed there by hand). */
export async function accountInfo(): Promise<{
  tier: Tier;
  usedBytes: number;
  quotaBytes: number;
}> {
  const p = await api().ensureProfile();
  return { tier: p.tier, usedBytes: p.used_bytes, quotaBytes: p.quota_bytes };
}
