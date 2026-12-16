import { afterEach, expect, test, vi } from "vitest";
import { markSignInOffered, shouldWelcome, signInOffered } from "./firstLaunch";

const fresh = {
  firstRun: true,
  vaultOpen: false,
  offered: false,
};

afterEach(() => vi.unstubAllGlobals());

test("a new install with no vault yet starts with the welcome and its sign-in", () => {
  expect(shouldWelcome(fresh)).toBe(true);
});

test.each([
  ["an update, not a new install", { firstRun: false }],
  ["a vault is open already", { vaultOpen: true }],
  ["already offered once", { offered: true }],
])("no welcome: %s", (_why, change) => {
  expect(shouldWelcome({ ...fresh, ...change })).toBe(false);
});

test("the offer is remembered, and not offered again after it", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  expect(signInOffered()).toBe(false);
  markSignInOffered();
  expect(signInOffered()).toBe(true);
});

test("blocked storage means the offer is made again next launch, never an error", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  });
  expect(signInOffered()).toBe(false);
  expect(() => markSignInOffered()).not.toThrow();
});
