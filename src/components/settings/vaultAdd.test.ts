// Bringing vaults from the account to a computer: where they go, and what happens when that cannot be.
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";
import type { Vaults } from "../../hooks/useVaults";
import type { ScopeInfo } from "../../lib/sync/neonApi";

const h = vi.hoisted(() => ({
  folders: new Set<string>(),
  prefs: new Map<string, string>(),
  picks: [] as string[],
  /** Where each folder dialog opened */
  openedAt: [] as (string | undefined)[],
  expected: new Map<string, string>(),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async (p: string) => h.folders.has(p),
  mkdir: async (p: string) => void h.folders.add(p),
  remove: async (p: string) => void h.folders.delete(p),
}));
vi.mock("../../lib/platform", () => ({ IS_MOBILE: false }));
vi.mock("../../lib/prefs", () => ({
  readPref: (k: string) => h.prefs.get(k) ?? null,
  writePref: (k: string, v: string) => void h.prefs.set(k, v),
}));
vi.mock("../../lib/vault/vault", () => ({
  pickVaultPath: async (_title: string, startAt?: string) => {
    h.openedAt.push(startAt);
    return h.picks.shift() ?? null;
  },
}));
vi.mock("../../lib/sync/service", () => ({
  expectDownload: (p: string, scope: string) => void h.expected.set(p, scope),
  stopSyncing: async (p: string) => void h.expected.delete(p),
  syncVaultNow: async () => null,
}));

// A fresh import is a restart of the app
let app: typeof import("./vaultAdd");
const restart = async () => {
  vi.resetModules();
  app = await import("./vaultAdd");
};

const remote = (id: string, name: string): ScopeInfo => ({
  id,
  kind: "vault",
  name,
  role: "owner",
  head: 0,
});
/** The list of vaults, as far as adding goes: `answer` is what `add` says */
const vaultsOf = (answer: () => Awaited<ReturnType<Vaults["add"]>>) => {
  const added: { path: string; open?: boolean }[] = [];
  const vaults = {
    vaults: [],
    add: async (path: string, options?: { open?: boolean }) => {
      const said = answer();
      if (said === null) added.push({ path, open: options?.open });
      return said;
    },
  } as unknown as Vaults;
  return { vaults, added };
};

beforeEach(async () => {
  h.folders = new Set(["D:/Vaults"]);
  h.openedAt = [];
  h.prefs.clear();
  h.expected.clear();
  h.picks = [];
  await restart();
});

test("one vault or all go into one folder that is asked for once, each in a new folder of its name", async () => {
  h.picks = ["D:/Vaults"];
  const { vaults, added } = vaultsOf(() => null);
  assert.deepEqual(await app.downloadAll(vaults, [remote("s1", "Notes")]), {
    added: true,
    message: null,
  });
  // not asked again; "Notes" is there now, so the next one of that name gets a number, and only the first of them opens
  await app.downloadAll(vaults, [remote("s2", "Notes"), remote("s3", "Work")]);
  assert.deepEqual(added, [
    { path: "D:/Vaults/Notes", open: true },
    { path: "D:/Vaults/Notes 2", open: true },
    { path: "D:/Vaults/Work", open: false },
  ]);
  assert.equal(h.expected.get("D:/Vaults/Notes 2"), "s2");
});

test("after a restart the folder is asked for again, from the last place: until it is chosen the app may not read a new vault in it", async () => {
  h.picks = ["D:/Vaults"];
  const { vaults, added } = vaultsOf(() => null);
  await app.downloadAll(vaults, [remote("s1", "Notes")]);
  await restart();
  // nothing chosen: nothing is added, and no error either
  assert.deepEqual(await app.downloadAll(vaults, [remote("s2", "Work")]), {
    added: false,
    message: null,
  });
  h.picks = ["D:/Vaults"];
  assert.equal(
    (await app.downloadAll(vaults, [remote("s2", "Work")])).added,
    true,
  );
  assert.deepEqual(h.openedAt, [undefined, "D:/Vaults", "D:/Vaults"]);
  assert.equal(added[1].path, "D:/Vaults/Work");
});

test("held back by a note that could not be saved, a vault leaves no folder behind and downloads nothing later", async () => {
  h.picks = ["D:/Vaults"];
  const { vaults } = vaultsOf(() => "unsaved");
  const result = await app.downloadAll(vaults, [remote("s1", "Notes")]);
  assert.deepEqual(result, { added: false, message: null });
  assert.deepEqual([...h.folders], ["D:/Vaults"]);
  assert.equal(h.expected.size, 0);
  assert.equal(
    (await app.createVault(vaults, "New", "D:/Vaults")).added,
    false,
  );
  assert.deepEqual([...h.folders], ["D:/Vaults"]);
});
