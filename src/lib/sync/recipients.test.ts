import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import type { Members } from "./neonApi";
import {
  pastRecipients,
  rememberedRecipients,
  rememberRecipient,
  SHOWN,
} from "./recipients";

afterEach(() => vi.unstubAllGlobals());

const member = (email: string | null, you = false) => ({
  user_id: email ?? "?",
  name: "",
  email,
  role: "editor" as const,
  you,
});
const invite = (email: string) => ({ id: email, email, created_at: "" });
const share = (members: ReturnType<typeof member>[], invites: string[] = []) =>
  ({ members, invites: invites.map(invite) }) satisfies Members;

test("pastRecipients: remembered first, then the members and invitations of the own shares", () => {
  const got = pastRecipients(
    [
      share([member("me@x.io", true), member("ann@x.io")], ["bob@x.io"]),
      share([member("cy@x.io")]),
    ],
    ["dee@x.io"],
    [],
  );
  assert.deepEqual(got, ["dee@x.io", "ann@x.io", "bob@x.io", "cy@x.io"]);
});

test("pastRecipients: each address once whatever its case, none that are in the share already", () => {
  const got = pastRecipients(
    [share([member("Ann@x.io")], ["BOB@x.io"]), share([member("ann@X.io")])],
    ["ann@x.io", "  eve@x.io "],
    ["bob@x.io"],
  );
  assert.deepEqual(got, ["ann@x.io", "eve@x.io"]);
});

test("pastRecipients: a member with no address (a share of someone else) is skipped, and at most SHOWN come back", () => {
  assert.deepEqual(pastRecipients([share([member(null)])], [], []), []);
  const many = Array.from({ length: SHOWN + 4 }, (_, i) => `p${i}@x.io`);
  assert.equal(pastRecipients([], many, []).length, SHOWN);
  assert.deepEqual(pastRecipients([], many, []), many.slice(0, SHOWN));
});

test("rememberRecipient keeps the newest first, once, and the last 20", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  assert.deepEqual(rememberedRecipients(), []);
  rememberRecipient("a@x.io");
  rememberRecipient(" b@x.io ");
  rememberRecipient("A@x.io");
  rememberRecipient("   ");
  assert.deepEqual(rememberedRecipients(), ["A@x.io", "b@x.io"]);
  for (let i = 0; i < 25; i++) rememberRecipient(`n${i}@x.io`);
  const all = rememberedRecipients();
  assert.equal(all.length, 20);
  assert.equal(all[0], "n24@x.io");
});

test("rememberedRecipients: a corrupt value is no list, and storage that throws is no list", () => {
  vi.stubGlobal("localStorage", { getItem: () => "{not json" });
  assert.deepEqual(rememberedRecipients(), []);
  vi.stubGlobal("localStorage", { getItem: () => '{"a":1}' });
  assert.deepEqual(rememberedRecipients(), []);
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
  });
  assert.deepEqual(rememberedRecipients(), []);
});
