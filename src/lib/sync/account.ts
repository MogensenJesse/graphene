// src/lib/sync/account.ts
// The signed-in account of this device: the session (kept in localStorage; a keychain is the next step, see AGENTS.md), the server calls
// made with it, and the sign-in steps the Account panel runs. One per app: every vault that syncs uses the same account.
import { readPref, writePref } from "../prefs";
import { type Api, createApi, type Tier } from "./neonApi";
import {
  appHttp,
  type Http,
  type Session,
  sendCode,
  signOut,
  tokenSource,
  verifyCode,
} from "./neonAuth";

const KEY = "graphene.syncSession";

function load(): Session | null {
  try {
    const v = JSON.parse(readPref(KEY) || "null") as Partial<Session> | null;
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

let session: Session | null = load();
const listeners = new Set<() => void>();

export const getSession = (): Session | null => session;

/** For `useSyncExternalStore`: the panels follow a sign-in or a sign-out that the sync itself ran into (an expired session). */
export const subscribeSession = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function setSession(next: Session | null) {
  session = next;
  writePref(KEY, next ? JSON.stringify(next) : ""); // "" reads back as no session
  for (const listener of listeners) listener();
}

let http: Http = appHttp;
let tokens = tokenSource(http, getSession, setSession);
let current: Api | null = null;

/** The server calls with this device's session. They throw `SessionExpired` when there is none. */
export function api(): Api {
  current ??= createApi(http, tokens.token, tokens.forget);
  return current;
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
  setSession(await verifyCode(http, email.trim(), code));
  tokens.forget();
  return (await api().ensureProfile()).tier;
}

export async function leave(): Promise<void> {
  const was = session;
  setSession(null);
  tokens.forget();
  if (was) await signOut(http, was);
}

/** The account's plan and storage, read from the server (a plan is changed there by hand). */
export async function accountInfo(): Promise<{
  tier: Tier;
  usedBytes: number;
  quotaBytes: number;
}> {
  const p = await api().ensureProfile();
  return { tier: p.tier, usedBytes: p.used_bytes, quotaBytes: p.quota_bytes };
}
