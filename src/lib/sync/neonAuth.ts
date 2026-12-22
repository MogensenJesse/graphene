// Signing in with an email code against Neon Auth (managed Better Auth) is done in Rust (src-tauri/src/auth.rs): the session cookie, the
// long-lived credential (7 days, renewed as it is used), goes from the server into the credential store and never reaches the page.
// What is here: the commands that do it, the errors they answer with, and the short token (a JWT, 15 minutes) that the cookie buys and
// the Data API wants. The Data API calls themselves still run from the page, over a `fetch` that goes through Rust (tauri-plugin-http),
// with that token.
import { invoke } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

export const API_URL =
  "https://ep-spring-fog-bgyq4f3j.apirest.c-9.eu-central-1.aws.neon.tech/neondb/rest/v1";

export type Http = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>;

/**
 * A `fetch` that cuts a call off when it has not finished (the answer and its body) after `ms`. A weak signal or a captive Wi-Fi can leave
 * a call hanging, and a sync waits for its calls: without this the vault would say "syncing" until the app is restarted.
 */
export const withTimeout =
  (fetcher: typeof tauriFetch, ms: number): Http =>
  (url, init) =>
    fetcher(url, { ...init, signal: AbortSignal.timeout(ms) });

// Two minutes: a push is at most 3 MB and an image 8 MB, which a slow mobile connection still moves in that time
const CALL_TIMEOUT_MS = 120_000;

/** A call that got no (whole) answer: offline, the service is down, or something on the way answered instead. */
export class Unreachable extends Error {}

/** The app's `fetch`: the one that goes through Rust. */
export const appHttp: Http = withTimeout(tauriFetch, CALL_TIMEOUT_MS);

/** Who is signed in on this device. The cookie that proves it is in Rust and is never given to the page. */
export interface Session {
  userId: string;
  email: string;
}

/** A failure with a sentence the person can read. */
export class AuthError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** The session is not valid any more (expired, signed out elsewhere): sign in again. */
export class SessionExpired extends AuthError {
  constructor() {
    super("You were signed out. Sign in again to keep syncing.", 401);
  }
}

/**
 * The session is valid but too old for the device calls (Neon Auth wants a sign-in less than a day old for them): it is kept, and signing
 * out and in again makes them work.
 */
export class SessionNotFresh extends AuthError {
  constructor() {
    super(
      "This sign-in is more than a day old, so the device list and signing out the other devices need a new one: sign out, then sign in again.",
      403,
    );
  }
}

/**
 * What a command that failed rejects with (`AuthError` in auth.rs): a sentence from the server or from the sign-in steps, a session that
 * is over (already cleared there), one too old for the device calls, or a call that got no answer (`Unreachable`).
 */
function fromRust(err: unknown): unknown {
  const e = err as {
    kind?: string;
    message?: unknown;
    status?: unknown;
  } | null;
  if (e?.kind === "expired") return new SessionExpired();
  if (e?.kind === "notFresh") return new SessionNotFresh();
  if (e?.kind === "auth")
    return new AuthError(
      String(e.message),
      typeof e.status === "number" ? e.status : 0,
    );
  const text = typeof e?.message === "string" ? e.message : String(err);
  return e?.kind === "network" ? new Unreachable(text) : new Error(text);
}

async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw fromRust(err);
  }
}

/** Mails a six-digit code to `email` (a new address makes an account when the code is used). */
export const sendCode = (email: string) =>
  call<void>("auth_send_code", { email });

/** Signs in with the code from the mail. Rust keeps the cookie and answers who it is for. */
export const signInWithCode = (email: string, code: string) =>
  call<Session>("auth_sign_in", { email, code });

/** Who is signed in, from what Rust keeps between runs, or nobody. */
export const savedSession = () => call<Session | null>("auth_session");

/** Drops the session on this device and tells the server, which may fail without anyone noticing: signing out works offline. */
export const signOut = () => call<void>("auth_sign_out");

/**
 * Ends every session of this account but this one. The other devices are refused at their next token, so they stop syncing within
 * the 15 minutes their last token has left. A session the server does not accept throws `SessionExpired`.
 */
export const signOutOthers = () => call<void>("auth_sign_out_others");

/** A device this account is signed in on, as the server lists it (its sessions; the secret token is left out). */
export interface Device {
  name: string;
  signedInAt: number;
  /** The session this device is using. */
  current: boolean;
}

/** The devices signed in to this account, newest first. A session the server does not accept throws `SessionExpired`. */
export async function listDevices(): Promise<Device[]> {
  const rows =
    await call<{ name: string; createdAt: string | null; current: boolean }[]>(
      "auth_devices",
    );
  return rows
    .map((r) => ({
      name: r.name,
      signedInAt: (r.createdAt && Date.parse(r.createdAt)) || 0,
      current: r.current,
    }))
    .sort((a, b) => b.signedInAt - a.signedInAt);
}

/** A new JWT, bought with the cookie Rust holds. A cookie the server does not accept throws `SessionExpired`. */
export const requestToken = () => call<string>("auth_token");

/** The expiry of a JWT in ms since 1970, or 0 when it has none. */
export function jwtExpiry(jwt: string): number {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(part)) as { exp?: number };
    return typeof exp === "number" ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

const SKEW_MS = 60_000;

/**
 * A function that gives a valid JWT: the last one while it has more than a minute left, else a new one from `ask`. `onExpired` is told
 * when `ask` finds the session over. `forget` drops the cached token (after a 401).
 */
export function tokenSource(
  ask: () => Promise<string>,
  onExpired: () => void,
  now: () => number = Date.now,
) {
  let cached: { jwt: string; exp: number } | null = null;
  let pending: Promise<string> | null = null;

  async function fetchToken(): Promise<string> {
    let jwt: string;
    try {
      jwt = await ask();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      throw err;
    }
    cached = { jwt, exp: jwtExpiry(jwt) };
    return jwt;
  }

  return {
    token(): Promise<string> {
      if (cached && cached.exp - SKEW_MS > now())
        return Promise.resolve(cached.jwt);
      // two calls at once share one request
      pending ??= fetchToken().finally(() => {
        pending = null;
      });
      return pending;
    },
    forget() {
      cached = null;
    },
  };
}
