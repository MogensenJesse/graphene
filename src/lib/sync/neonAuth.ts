// src/lib/sync/neonAuth.ts
// Signing in with an email code against Neon Auth (managed Better Auth), over a `fetch` that runs in Rust (tauri-plugin-http), so there
// is no CORS and no Origin check, and the session cookie can be read. The cookie is the long-lived credential (7 days, renewed as it is
// used); the token the Data API wants is a short JWT (15 minutes) that the cookie buys from /token.
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

export const AUTH_URL =
  "https://ep-spring-fog-bgyq4f3j.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth";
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

/** The app's `fetch`: the one that goes through Rust. */
export const appHttp: Http = withTimeout(tauriFetch, CALL_TIMEOUT_MS);

/** What is kept between runs: the session cookie (`name=value`) and who it is for. */
export interface Session {
  cookie: string;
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

const COOKIE_NAME = "__Secure-neon-auth.session_token";

/** The session cookie a response sets, as `name=value`, or null. */
export function cookieFrom(res: Response): string | null {
  const list = res.headers.getSetCookie?.() ?? [
    res.headers.get("set-cookie") ?? "",
  ];
  for (const line of list) {
    const m = new RegExp(`${COOKIE_NAME}=([^;,\\s]+)`).exec(line);
    if (m) return `${COOKIE_NAME}=${m[1]}`;
  }
  return null;
}

// Better Auth refuses a request that has no Origin (it treats it as a script on someone else's page). This is the origin of the app's own
// page, which the project lists as trusted (server/README.md).
const ORIGIN = "http://tauri.localhost";
const json = { "Content-Type": "application/json", Origin: ORIGIN };

async function fail(res: Response, doing: string): Promise<never> {
  let message = "";
  try {
    const body = (await res.json()) as { message?: unknown };
    if (typeof body.message === "string") message = body.message;
  } catch {}
  if (res.status === 429)
    throw new AuthError("Too many tries. Wait a minute and try again.", 429);
  throw new AuthError(
    message ? `${doing}: ${message}` : `${doing} (error ${res.status})`,
    res.status,
  );
}

/** Mails a six-digit code to `email` (a new address makes an account when the code is used). */
export async function sendCode(http: Http, email: string): Promise<void> {
  const res = await http(`${AUTH_URL}/email-otp/send-verification-otp`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email, type: "sign-in" }),
  });
  if (!res.ok) await fail(res, "Could not send the code");
}

/**
 * Signs in with the code from the mail. `device` (Windows, Android...) goes into the user agent that the server keeps with the session,
 * which is how the Account panel names a device later; the plugin's own agent says nothing about which device it is.
 */
export async function verifyCode(
  http: Http,
  email: string,
  code: string,
  device?: string,
): Promise<Session> {
  const res = await http(`${AUTH_URL}/sign-in/email-otp`, {
    method: "POST",
    headers: device ? { ...json, "User-Agent": `Graphene (${device})` } : json,
    body: JSON.stringify({ email, otp: code.trim() }),
  });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401)
      throw new AuthError("That code is wrong or has expired.", res.status);
    await fail(res, "Could not sign in");
  }
  const cookie = cookieFrom(res);
  const body = (await res.json()) as { user?: { id?: string; email?: string } };
  if (!cookie || !body.user?.id)
    throw new AuthError("The sign-in did not come back with a session.");
  return { cookie, userId: body.user.id, email: body.user.email ?? email };
}

export async function signOut(http: Http, session: Session): Promise<void> {
  try {
    await http(`${AUTH_URL}/sign-out`, {
      method: "POST",
      headers: { ...json, Cookie: session.cookie },
      body: "{}",
    });
  } catch {
    // signing out here must work offline: the session is dropped on this device either way
  }
}

/** A device this account is signed in on, as the server lists it (its sessions; the secret token is left out). */
export interface Device {
  name: string;
  signedInAt: number;
  /** The session this device is using. */
  current: boolean;
}

/** The name `verifyCode` gave a device, or a plain one for a sign-in from before names. */
export const deviceName = (userAgent: unknown): string =>
  (typeof userAgent === "string" &&
    /^Graphene \((.+)\)$/.exec(userAgent)?.[1]) ||
  "Another device";

/** The session token inside the cookie (`name=token.signature`). */
const tokenOf = (cookie: string): string =>
  cookie.slice(COOKIE_NAME.length + 1).split(".")[0];

/** The devices signed in to this account, newest first. A session the server does not accept throws `SessionExpired`. */
export async function listDevices(
  http: Http,
  session: Session,
): Promise<Device[]> {
  const res = await http(`${AUTH_URL}/list-sessions`, {
    headers: { Cookie: session.cookie, Origin: ORIGIN },
  });
  if (res.status === 401) throw new SessionExpired();
  if (!res.ok) await fail(res, "Could not list your devices");
  const rows = (await res.json()) as unknown;
  const mine = tokenOf(session.cookie);
  return (Array.isArray(rows) ? rows : [])
    .map(
      (r: { token?: unknown; userAgent?: unknown; createdAt?: unknown }) => ({
        name: deviceName(r.userAgent),
        signedInAt:
          typeof r.createdAt === "string" ? Date.parse(r.createdAt) : 0,
        current: r.token === mine,
      }),
    )
    .sort((a, b) => b.signedInAt - a.signedInAt);
}

/**
 * Ends every session of this account but this one. The other devices are refused at their next token, so they stop syncing within
 * the 15 minutes their last token has left.
 */
export async function signOutOthers(
  http: Http,
  session: Session,
): Promise<void> {
  const res = await http(`${AUTH_URL}/revoke-other-sessions`, {
    method: "POST",
    headers: { ...json, Cookie: session.cookie },
    body: "{}",
  });
  if (res.status === 401) throw new SessionExpired();
  if (!res.ok) await fail(res, "Could not sign out the other devices");
}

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
 * A function that gives a valid JWT: the last one while it has more than a minute left, else a new one from the cookie. A cookie
 * the server renewed is handed to `onSession` so it is kept. `forget` drops the cached token (after a 401). A cookie the server
 * does not accept throws `SessionExpired`.
 */
export function tokenSource(
  http: Http,
  getSession: () => Session | null,
  onSession: (s: Session | null) => void,
  now: () => number = Date.now,
) {
  let cached: { jwt: string; exp: number } | null = null;
  let pending: Promise<string> | null = null;

  async function fetchToken(): Promise<string> {
    const session = getSession();
    if (!session) throw new SessionExpired();
    const res = await http(`${AUTH_URL}/token`, {
      headers: { Cookie: session.cookie, Origin: ORIGIN },
    });
    if (res.status === 401) {
      onSession(null);
      throw new SessionExpired();
    }
    if (!res.ok) await fail(res, "Could not reach the sync service");
    const renewed = cookieFrom(res);
    if (renewed && renewed !== session.cookie)
      onSession({ ...session, cookie: renewed });
    const { token } = (await res.json()) as { token?: string };
    if (!token) throw new AuthError("The sync service gave no token.");
    cached = { jwt: token, exp: jwtExpiry(token) };
    return token;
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
