// src/lib/sync/account.ts
// The signed-in account of this device: the session (kept in the operating system's credential store through Rust, see
// src-tauri/src/session_store.rs; in localStorage where there is none), the server calls made with it, and the sign-in steps the Account
// panel runs. One per app: every vault that syncs uses the same account.
import { invoke } from "@tauri-apps/api/core";
import { OS_NAME } from "../platform";
import { readPref, writePref } from "../prefs";
import { type Api, createApi, type Tier } from "./neonApi";
import {
  appHttp,
  type Http,
  listDevices,
  type Session,
  SessionExpired,
  sendCode,
  signOut,
  signOutOthers,
  tokenSource,
  verifyCode,
} from "./neonAuth";

const KEY = "graphene.syncSession"; // where earlier versions kept the session, and where it stays when there is no credential store

/** Where the session is kept, as text. The real one is the operating system's credential store, asked through Rust. */
export interface SessionStore {
  get(): Promise<string | null>;
  set(text: string): Promise<void>;
  clear(): Promise<void>;
}

const credentialStore: SessionStore = {
  get: () => invoke<string | null>("session_get"),
  set: (value) => invoke("session_set", { value }),
  clear: () => invoke("session_clear"),
};

let store = credentialStore;
let keeping = false; // true once the store has answered: the session is kept there and not in localStorage

function parse(text: string | null): Session | null {
  try {
    const v = JSON.parse(text || "null") as Partial<Session> | null;
    return v &&
      typeof v.cookie === "string" &&
      typeof v.userId === "string" &&
      typeof v.email === "string"
      ? { cookie: v.cookie, userId: v.userId, email: v.email }
      : null;
  } catch {
    return null;
  }
}

let session: Session | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/**
 * Reads the session once, before the first render. An earlier version kept it in localStorage: it is moved to the credential store and
 * removed from localStorage. Where there is no store (it answers an error) the localStorage copy is used, as before.
 */
export async function loadSession(): Promise<void> {
  const old = readPref(KEY);
  try {
    let text = await store.get();
    if (!text && old) {
      await store.set(old);
      text = old;
    }
    if (old) writePref(KEY, "");
    keeping = true;
    session = parse(text);
  } catch {
    keeping = false;
    session = parse(old);
  }
  notify();
}

export const getSession = (): Session | null => session;

/** For `useSyncExternalStore`: the panels follow a sign-in or a sign-out that the sync itself ran into (an expired session). */
export const subscribeSession = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

let writes: Promise<void> = Promise.resolve();

function setSession(next: Session | null) {
  session = next;
  if (keeping) {
    // One write at a time and in order, so a sign-out right after a sign-in cannot be overtaken. A write that fails leaves the session in
    // memory only: this run stays signed in and the next start asks again.
    writes = writes
      .then(() => (next ? store.set(JSON.stringify(next)) : store.clear()))
      .catch((err) => console.error("could not save the session", err));
  } else writePref(KEY, next ? JSON.stringify(next) : ""); // "" reads back as no session
  notify();
}

let http: Http = appHttp;
let tokens = tokenSource(http, getSession, setSession);
let current: Api | null = null;

/** The server calls with this device's session. They throw `SessionExpired` when there is none. */
export function api(): Api {
  current ??= createApi(http, tokens.token, tokens.forget);
  return current;
}

/** Tests: a store held in memory instead of the credential store. */
export function storeForTests(next: SessionStore) {
  store = next;
  keeping = false;
}

/** Tests: a scripted `fetch` instead of the one that goes through Rust, and no session. */
export function useHttpForTests(next: Http) {
  http = next;
  tokens = tokenSource(http, getSession, setSession);
  current = null;
  setSession(null);
}

export const requestCode = (email: string) => sendCode(http, email.trim());

export async function signIn(email: string, code: string): Promise<Tier> {
  setSession(await verifyCode(http, email.trim(), code, OS_NAME));
  tokens.forget();
  return (await api().ensureProfile()).tier;
}

export async function leave(): Promise<void> {
  const was = session;
  setSession(null);
  tokens.forget();
  if (was) await signOut(http, was);
}

/** A call made with this device's session; a session the server does not accept any more signs this device out. */
async function asSession<T>(job: (s: Session) => Promise<T>): Promise<T> {
  if (!session) throw new SessionExpired();
  try {
    return await job(session);
  } catch (err) {
    if (err instanceof SessionExpired) {
      setSession(null);
      tokens.forget();
    }
    throw err;
  }
}

/** The devices this account is signed in on (Account panel). */
export const devices = () => asSession((s) => listDevices(http, s));

/** Signs every other device out of this account. */
export const leaveOthers = () => asSession((s) => signOutOthers(http, s));

/** The account's plan and storage, read from the server (a plan is changed there by hand). */
export async function accountInfo(): Promise<{
  tier: Tier;
  usedBytes: number;
  quotaBytes: number;
}> {
  const p = await api().ensureProfile();
  return { tier: p.tier, usedBytes: p.used_bytes, quotaBytes: p.quota_bytes };
}
