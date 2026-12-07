// src/lib/sync/account.test.ts
// The wiring between the page and Rust (src-tauri/src/auth.rs, tested there against a local server): which command each step calls, what
// the page keeps (who is signed in, never a cookie) and what a failure of a command turns into.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const WHO = { userId: "u1", email: "a@b.test" };
const host = vi.hoisted(() => ({
  calls: [] as { command: string; args?: Record<string, unknown> }[],
  // What Rust answers: a value, or a thrown failure as Tauri hands it to the page (the serialized `AuthError`)
  answer: (_command: string, _args?: Record<string, unknown>): unknown => null,
  fetches: [] as { url: string; headers: Record<string, string> }[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Record<string, unknown>) => {
    host.calls.push({ command, args });
    return host.answer(command, args);
  },
}));
// The Data API call that follows a sign-in
vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: async (url: string, init?: { headers?: Record<string, string> }) => {
    host.fetches.push({ url, headers: init?.headers ?? {} });
    return new Response(
      JSON.stringify({
        user_id: "u1",
        tier: "paid",
        used_bytes: 1,
        quota_bytes: 2,
      }),
    );
  },
}));

const commands = () => host.calls.map((c) => c.command);

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  return data;
}

// A fresh import is a restart of the app
async function startApp() {
  vi.resetModules();
  return import("./account");
}

beforeEach(() => {
  host.calls = [];
  host.fetches = [];
  host.answer = () => null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("who is signed in comes from Rust after a start, and the page has no cookie", async () => {
  const data = stubStorage();
  host.answer = (command) => (command === "auth_session" ? WHO : null);
  const account = await startApp();
  expect(account.getSession()).toBeNull(); // until it is asked
  await account.loadSession();
  expect(account.getSession()).toEqual(WHO);
  expect(commands()).toEqual(["auth_session"]);
  expect(JSON.stringify([account.getSession(), [...data]])).not.toMatch(
    /cookie|session_token/,
  );
});

test("a command that cannot answer is nobody signed in, and a cookie an early build left in localStorage is emptied", async () => {
  const key = "graphene.syncSession";
  const data = stubStorage({
    [key]: '{"cookie":"__Secure-neon-auth.session_token=abc"}',
  });
  host.answer = () => {
    throw new Error("no credential store");
  };
  const account = await startApp();
  await account.loadSession();
  expect(account.getSession()).toBeNull();
  expect(data.get(key)).toBe("");
});

test("signing in gives Rust the email and the code, keeps only who it is, and then asks the server with a token from Rust", async () => {
  stubStorage();
  host.answer = (command) =>
    command === "auth_sign_in"
      ? WHO
      : command === "auth_token"
        ? "jwt-from-rust"
        : null;
  const account = await startApp();
  const told: unknown[] = [];
  account.subscribeSession(() => told.push(account.getSession()));
  expect(await account.signIn(" a@b.test ", "123456")).toBe("paid");
  expect(host.calls[0]).toEqual({
    command: "auth_sign_in",
    args: { email: " a@b.test ", code: "123456" },
  });
  expect(account.getSession()).toEqual(WHO);
  expect(told).toEqual([WHO]);
  expect(host.fetches).toHaveLength(1);
  expect(host.fetches[0].url).toMatch(/\/rpc\/ensure_profile$/);
  expect(host.fetches[0].headers.Authorization).toBe("Bearer jwt-from-rust");
});

test("a failure of a command turns into the page's own errors", async () => {
  stubStorage();
  const account = await startApp();
  const { AuthError, SessionExpired } = await import("./neonAuth");
  host.answer = () => {
    throw {
      kind: "auth",
      message: "That code is wrong or has expired.",
      status: 400,
    };
  };
  const wrong = await account.signIn("a@b.test", "0").catch((e) => e);
  expect(wrong).toBeInstanceOf(AuthError);
  expect(wrong).not.toBeInstanceOf(SessionExpired);
  expect(wrong.message).toBe("That code is wrong or has expired.");
  expect(wrong.status).toBe(400);
  host.answer = () => {
    throw { kind: "expired" };
  };
  expect(await account.requestCode("a@b.test").catch((e) => e)).toBeInstanceOf(
    SessionExpired,
  );
  // a call that got no answer is a plain error, which the sync words as "could not reach"
  host.answer = () => {
    throw { kind: "network", message: "error sending request" };
  };
  const offline = await account.requestCode("a@b.test").catch((e) => e);
  expect(offline).not.toBeInstanceOf(AuthError);
  expect(offline.message).toBe("error sending request");
});

test("signing out drops the session here at once and then tells Rust", async () => {
  stubStorage();
  let release = () => {};
  host.answer = (command) =>
    command === "auth_session"
      ? WHO
      : command === "auth_sign_out"
        ? new Promise<void>((resolve) => {
            release = resolve;
          })
        : null;
  const account = await startApp();
  await account.loadSession();
  const told: unknown[] = [];
  account.subscribeSession(() => told.push(account.getSession()));
  const leaving = account.leave();
  expect(account.getSession()).toBeNull(); // before Rust, and the server, have answered
  expect(told).toEqual([null]);
  expect(commands()).toEqual(["auth_session", "auth_sign_out"]);
  release();
  await leaving;
});

test("the devices come back newest first, and a session the server refuses signs this device out", async () => {
  stubStorage();
  host.answer = (command) =>
    command === "auth_session"
      ? WHO
      : command === "auth_devices"
        ? [
            {
              name: "Windows",
              createdAt: "2026-12-01T10:00:00.000Z",
              current: false,
            },
            {
              name: "Android",
              createdAt: "2026-12-04T10:00:00.000Z",
              current: true,
            },
            { name: "Another device", createdAt: null, current: false },
          ]
        : null;
  const account = await startApp();
  await account.loadSession();
  expect(await account.devices()).toEqual([
    {
      name: "Android",
      signedInAt: Date.parse("2026-12-04T10:00:00Z"),
      current: true,
    },
    {
      name: "Windows",
      signedInAt: Date.parse("2026-12-01T10:00:00Z"),
      current: false,
    },
    { name: "Another device", signedInAt: 0, current: false },
  ]);

  host.answer = () => {
    throw { kind: "expired" };
  };
  await expect(account.devices()).rejects.toThrow(/signed out/);
  expect(account.getSession()).toBeNull();
  // with nobody signed in there is nothing to ask
  const before = host.calls.length;
  await expect(account.leaveOthers()).rejects.toThrow(/signed out/);
  expect(host.calls).toHaveLength(before);
});

test("a sign-in too old for the device calls keeps the session and says what to do", async () => {
  stubStorage();
  host.answer = (command) => {
    if (command === "auth_session") return WHO;
    throw { kind: "notFresh" };
  };
  const account = await startApp();
  const { AuthError, SessionNotFresh } = await import("./neonAuth");
  await account.loadSession();
  const refused = await account.devices().catch((e) => e);
  expect(refused).toBeInstanceOf(SessionNotFresh);
  // an AuthError, so the panel shows its sentence like any other
  expect(refused).toBeInstanceOf(AuthError);
  expect(refused.message).toMatch(/sign out, then sign in again/);
  expect(await account.leaveOthers().catch((e) => e)).toBeInstanceOf(
    SessionNotFresh,
  );
  expect(account.getSession()).toEqual(WHO); // still signed in
});

test("signing out the other devices is one command", async () => {
  stubStorage();
  host.answer = (command) => (command === "auth_session" ? WHO : null);
  const account = await startApp();
  await account.loadSession();
  await account.leaveOthers();
  expect(commands()).toEqual(["auth_session", "auth_sign_out_others"]);
});
