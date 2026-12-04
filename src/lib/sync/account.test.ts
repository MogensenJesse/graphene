// src/lib/sync/account.test.ts
// Where the sync session is kept: the credential store, with an old localStorage copy moved over, or localStorage where there is no store.
import { afterEach, expect, test, vi } from "vitest";
import type { SessionStore } from "./account";

const KEY = "graphene.syncSession";
const SESSION = {
  cookie: "__Secure-neon-auth.session_token=abc",
  userId: "u1",
  email: "a@b.test",
};
const TEXT = JSON.stringify(SESSION);

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  return data;
}

/** A credential store in memory; `broken` fails every call (a platform without one), `failSet` only the writes. */
function memoryStore(
  text: string | null = null,
  { broken = false, failSet = false } = {},
) {
  const held = { text, calls: [] as string[] };
  const store: SessionStore = {
    get: async () => {
      if (broken) throw new Error("no credential store");
      held.calls.push("get");
      return held.text;
    },
    set: async (next) => {
      if (broken || failSet) throw new Error("cannot write");
      held.calls.push("set");
      held.text = next;
    },
    clear: async () => {
      if (broken) throw new Error("no credential store");
      held.calls.push("clear");
      held.text = null;
    },
  };
  return { store, held };
}

// A fresh import is a restart of the app
async function startApp(store: SessionStore) {
  vi.resetModules();
  const account = await import("./account");
  account.storeForTests(store);
  return account;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a session in the credential store is the signed-in account after a start", async () => {
  const data = stubStorage();
  const { store } = memoryStore(TEXT);
  const account = await startApp(store);
  expect(account.getSession()).toBeNull(); // until it is read
  await account.loadSession();
  expect(account.getSession()).toEqual(SESSION);
  expect(data.get(KEY)).toBeUndefined();
});

test("a session an earlier version left in localStorage moves to the credential store", async () => {
  const data = stubStorage({ [KEY]: TEXT });
  const { store, held } = memoryStore();
  const account = await startApp(store);
  await account.loadSession();
  expect(account.getSession()).toEqual(SESSION);
  expect(held.text).toBe(TEXT);
  expect(data.get(KEY)).toBe(""); // no cookie is left in the page's storage
});

test("when the credential store cannot take the old session it stays in localStorage", async () => {
  const data = stubStorage({ [KEY]: TEXT });
  const { store } = memoryStore(null, { failSet: true });
  const account = await startApp(store);
  await account.loadSession();
  expect(account.getSession()).toEqual(SESSION);
  expect(data.get(KEY)).toBe(TEXT);
});

test("without a credential store the session is read from and written to localStorage as before", async () => {
  const data = stubStorage();
  const { store } = memoryStore(null, { broken: true });
  const account = await startApp(store);
  account.useHttpForTests(async () => new Response("{}")); // also forgets any session
  data.set(KEY, TEXT);
  await account.loadSession();
  expect(account.getSession()).toEqual(SESSION);
  await account.leave();
  expect(account.getSession()).toBeNull();
  expect(data.get(KEY)).toBe("");
});

test("signing out empties the credential store, and a restart finds nobody signed in", async () => {
  stubStorage();
  const { store, held } = memoryStore(TEXT);
  const account = await startApp(store);
  account.useHttpForTests(async () => new Response("{}"));
  await account.loadSession();
  const told: (typeof SESSION | null)[] = [];
  account.subscribeSession(() => told.push(account.getSession()));
  await account.leave();
  await vi.waitFor(() => expect(held.text).toBeNull());
  expect(held.calls).toContain("clear");
  expect(told).toEqual([null]);

  const again = await startApp(store);
  await again.loadSession();
  expect(again.getSession()).toBeNull();
});

test("a session the server refuses when the devices are listed signs this device out", async () => {
  stubStorage();
  const { store, held } = memoryStore(TEXT);
  const account = await startApp(store);
  const asked: string[] = [];
  account.useHttpForTests(async (url) => {
    asked.push(url);
    return new Response("{}", { status: 401 });
  });
  await account.loadSession();
  await expect(account.devices()).rejects.toThrow(/signed out/);
  expect(account.getSession()).toBeNull();
  await vi.waitFor(() => expect(held.text).toBeNull());
  expect(asked).toEqual([expect.stringMatching(/\/list-sessions$/)]);
  // with nobody signed in there is nothing to ask
  await expect(account.leaveOthers()).rejects.toThrow(/signed out/);
  expect(asked).toHaveLength(1);
});
