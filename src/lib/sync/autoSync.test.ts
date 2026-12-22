// Which vaults start syncing by themselves: only on a paid account, never one that was switched off, is missing or already syncs, and
// never next to an account vault of the same name.
import assert from "node:assert/strict";
import { expect, test } from "vitest";
import type { VaultEntry } from "../vault/vaultList";
import { type AutoSyncDeps, autoStartSync, sameNameNotice } from "./autoSync";
import { ApiError, type ScopeInfo, type Tier } from "./neonApi";

const vault = (name: string, extra: Partial<VaultEntry> = {}): VaultEntry => ({
  path: `D:/${name}`,
  name,
  assistantAccess: true,
  ...extra,
});
const remote = (id: string, name: string): ScopeInfo => ({
  id,
  name,
  kind: "vault",
  role: "owner",
  head: 0,
});

function setup(
  over: {
    tier?: Tier | Error;
    remotes?: ScopeInfo[] | Error;
    scopes?: Record<string, string | null>;
    start?: (path: string) => Promise<void>;
  } = {},
) {
  const calls = { tier: 0, remotes: 0, started: [] as string[] };
  const deps: AutoSyncDeps = {
    tier: async () => {
      calls.tier++;
      if (over.tier instanceof Error) throw over.tier;
      return over.tier ?? "paid";
    },
    remotes: async () => {
      calls.remotes++;
      if (over.remotes instanceof Error) throw over.remotes;
      return over.remotes ?? [];
    },
    scopeOf: async (path) => over.scopes?.[path] ?? null,
    start: async (path) => {
      calls.started.push(path);
      await over.start?.(path);
    },
  };
  return { calls, deps };
}

const none = () => false;

test("a paid account starts every vault that is waiting, one after the other", async () => {
  const { calls, deps } = setup();
  const out = await autoStartSync(
    [vault("A"), vault("B")],
    none,
    new Set(),
    deps,
  );
  assert.deepEqual(calls.started, ["D:/A", "D:/B"]);
  assert.deepEqual(
    out.started.map((v) => v.name),
    ["A", "B"],
  );
  assert.equal(out.free, false);
});

test("a vault is looked at once: the second call does nothing and asks nothing", async () => {
  const { calls, deps } = setup();
  const tried = new Set<string>();
  await autoStartSync([vault("A")], none, tried, deps);
  const again = await autoStartSync([vault("A")], none, tried, deps);
  assert.deepEqual(again.started, []);
  assert.deepEqual(calls.started, ["D:/A"]);
  assert.equal(calls.tier, 1);
});

test("a vault that was switched off, is missing or already syncs is left alone, with no call to the account", async () => {
  const { calls, deps } = setup({ scopes: { "D:/C": "scope-c" } });
  const out = await autoStartSync(
    [vault("A", { syncOff: true }), vault("B"), vault("C")],
    (v) => v.name === "B",
    new Set(),
    deps,
  );
  assert.deepEqual(out.started, []);
  assert.equal(calls.tier, 0);
  assert.equal(calls.remotes, 0);
});

test("a vault whose sync state cannot be read is skipped this time, and the others start", async () => {
  const { calls, deps } = setup();
  const tried = new Set<string>();
  const out = await autoStartSync([vault("A"), vault("B")], none, tried, {
    ...deps,
    scopeOf: async (path) => {
      if (path === "D:/A") throw new Error("locked");
      return null;
    },
  });
  assert.deepEqual(calls.started, ["D:/B"]);
  assert.deepEqual(out.failed, []);
  assert.equal(tried.size, 1); // A is looked at again next time
});

test("a free account starts nothing and is not asked about the vaults of the account", async () => {
  const { calls, deps } = setup({ tier: "free" });
  const out = await autoStartSync([vault("A")], none, new Set(), deps);
  assert.equal(out.free, true);
  assert.deepEqual(calls.started, []);
  assert.equal(calls.remotes, 0);
});

test("when the account cannot be reached nothing is started and the vault is tried again next time", async () => {
  const tried = new Set<string>();
  const { deps } = setup({ tier: new Error("offline") });
  const out = await autoStartSync([vault("A")], none, tried, deps);
  assert.equal(out.offline, true);
  assert.equal(tried.size, 0);
  const second = setup();
  await autoStartSync([vault("A")], none, tried, second.deps);
  assert.deepEqual(second.calls.started, ["D:/A"]);
});

test("a vault whose name an account vault of this device's lacking carries is not started", async () => {
  const { calls, deps } = setup({
    remotes: [remote("r1", " notes "), remote("r2", "Travel")],
  });
  const out = await autoStartSync(
    [vault("Notes"), vault("Work")],
    none,
    new Set(),
    deps,
  );
  assert.deepEqual(
    out.sameName.map((v) => v.name),
    ["Notes"],
  );
  assert.deepEqual(calls.started, ["D:/Work"]);
});

test("an account vault that this device already has does not hold back a vault of that name", async () => {
  const { calls, deps } = setup({
    remotes: [remote("r1", "Notes")],
    scopes: { "D:/Other": "r1" }, // the account's "Notes" is the vault here called Other
  });
  const out = await autoStartSync(
    [vault("Other"), vault("Notes")],
    none,
    new Set(),
    deps,
  );
  assert.deepEqual(out.sameName, []);
  assert.deepEqual(calls.started, ["D:/Notes"]);
});

test("a refusal by the server is said once; a failure to reach it is tried again", async () => {
  const tried = new Set<string>();
  const { deps } = setup({
    start: async (path) => {
      throw path.endsWith("A")
        ? new ApiError("storage", 413, "PT413")
        : new Error("offline");
    },
  });
  const out = await autoStartSync([vault("A"), vault("B")], none, tried, deps);
  assert.equal(out.failed.length, 2);
  expect(out.failed[0].message).toMatch(/storage limit/);
  assert.equal(tried.has("d:/a"), true);
  assert.equal(tried.has("d:/b"), false);
});

test("the notice names the vault, or counts them", () => {
  assert.match(sameNameNotice(["Notes"]), /^"Notes" is not syncing yet/);
  const two = sameNameNotice(["A", "B"]);
  assert.match(two, /^2 vaults are not syncing yet/);
  assert.match(two, /"A", "B"/);
});
