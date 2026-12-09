import { afterEach, expect, test, vi } from "vitest";
import {
  markSignInOffered,
  shouldOfferSignIn,
  signInOffered,
} from "./firstLaunch";

const fresh = {
  firstRun: true,
  vaultOpen: true,
  offered: false,
  signedIn: false,
};

afterEach(() => vi.unstubAllGlobals());

test("a new install with a vault open and nobody signed in is offered sign-in", () => {
  expect(shouldOfferSignIn(fresh)).toBe(true);
});

test.each([
  ["an update, not a new install", { firstRun: false }],
  ["still choosing the first vault", { vaultOpen: false }],
  ["already offered once", { offered: true }],
  ["already signed in", { signedIn: true }],
])("not offered: %s", (_why, change) => {
  expect(shouldOfferSignIn({ ...fresh, ...change })).toBe(false);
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
