// What the app does around the engine: nothing for a vault that does not sync, a sentence for each way a sync fails, one run at a
// time per vault, a notice when the sync wrote into the vault, and a folder that is waiting to download a server vault.
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";
import { parseNoteFile } from "../fileFormat";
import { clearSyncLog, recentSyncs } from "./syncLog";
import { FakeIo } from "./testing/fakeIo";
import { FakeServer } from "./testing/fakeServer";

const h = vi.hoisted(() => ({
  signedIn: true,
  choseSignOut: false,
  ios: new Map<string, unknown>(),
  server: undefined as unknown,
  createVault: async (_n: string): Promise<string> => "scope-1",
  deleteAccount: async (): Promise<void> => {},
  deletedVaults: [] as string[],
  /** Runs before a vault is deleted on the account: a refusal */
  deleteVault: null as (() => Promise<void>) | null,
  /** The vaults on the account, by id */
  names: new Map<string, string>(),
  pulls: 0,
  headError: null as Error | null,
  /** Runs before a pull is answered: what happens while a sync waits for the server */
  duringPull: null as (() => Promise<void> | void) | null,
}));

vi.mock("./account", () => ({
  getSession: () => (h.signedIn ? { userId: "u", email: "e" } : null),
  choseSignOut: () => h.choseSignOut,
  leave: async () => {
    h.signedIn = false;
  },
  api: () => ({
    createVault: (n: string) => h.createVault(n),
    deleteAccount: () => h.deleteAccount(),
    deleteVault: async (scope: string) => {
      await h.deleteVault?.();
      h.deletedVaults.push(scope);
    },
    listScopes: async () =>
      [...h.names].map(([id, name]) => ({ id, name, kind: "vault" })),
    renameVault: async (scope: string, name: string) => {
      if (!h.names.has(scope))
        throw new ApiError("no such vault", 403, "PT403");
      h.names.set(scope, name);
    },
    remote: () => {
      const r = (h.server as FakeServer).remote();
      return {
        ...r,
        head: async () => {
          if (h.headError) throw h.headError;
          return r.head();
        },
        pull: async (since: number) => {
          h.pulls++;
          await h.duringPull?.();
          return r.pull(since);
        },
      };
    },
  }),
}));
vi.mock("./vaultIoTauri", () => {
  const ioOf = (v: string) => {
    if (!h.ios.has(v)) h.ios.set(v, new FakeIo());
    return h.ios.get(v) as FakeIo;
  };
  return {
    vaultIoTauri: ioOf,
    shareDiskTauri: (v: string) => ioOf(v).shareDisk,
    clearSyncState: async (v: string) => {
      ioOf(v).state = null;
    },
  };
});

const { ApiError } = await import("./neonApi");
const { Unreachable } = await import("./neonAuth");
const service = await import("./service");
const messages = await import("./syncMessages");
const status = await import("./syncStatus");

const state = (scope = "s") => JSON.stringify({ scope, cursor: 0, docs: {} });

beforeEach(() => {
  h.signedIn = true;
  h.choseSignOut = false;
  h.ios.clear();
  h.server = new FakeServer();
  h.pulls = 0;
  h.headError = null;
  h.duringPull = null;
  h.createVault = async () => "scope-1";
  h.deleteAccount = async () => {};
  h.deletedVaults = [];
  h.deleteVault = null;
  h.names.clear();
});

test("a vault that syncs has its name on the account, for the other devices; one that does not is left alone", async () => {
  const vault = new FakeIo();
  vault.state = state("s1");
  h.ios.set("/a", vault);
  h.names.set("s1", "Notes");
  const entry = (path: string, accountName?: string) => ({
    path,
    name: "x",
    assistantAccess: true,
    accountName,
  });
  assert.equal(await service.renameOnAccount("/a", "Work"), true);
  assert.equal(await service.renameOnAccount("/b", "Other"), false);
  assert.deepEqual(
    await service.accountNames([entry("/a", "Notes"), entry("/b")]),
    [{ path: "/a", name: "Work", was: "Notes" }],
  );
  h.names.clear();
  await assert.rejects(service.renameOnAccount("/a", "Gone"), ApiError);
  assert.deepEqual(await service.accountNames([entry("/a")]), []);
  h.signedIn = false;
  assert.deepEqual(await service.accountNames([entry("/a")]), []);
});

test("a vault that does not sync is left alone", async () => {
  assert.equal(await service.syncVaultNow("/a"), null);
  assert.equal(h.pulls, 0);
  assert.equal(status.getStatus("/a").state, "idle");
});

test("a signed-out device says so and does not call the server", async () => {
  h.signedIn = false;
  const vault = new FakeIo();
  vault.state = state();
  h.ios.set("/a", vault);
  assert.equal(await service.syncVaultNow("/a"), null);
  assert.equal(status.getStatus("/a").state, "error");
  assert.match(status.getStatus("/a").message ?? "", /signed out/);
  assert.equal(h.pulls, 0);
  // signed out by the person themself: no warning
  h.choseSignOut = true;
  assert.equal(await service.syncVaultNow("/a"), null);
  assert.deepEqual(status.getStatus("/a"), {
    state: "idle",
    at: null,
    message: null,
  });
});

test("a vault whose copy on the account was deleted elsewhere is marked, and starting again makes a new one", async () => {
  const vault = new FakeIo();
  vault.note("a1");
  vault.state = state();
  h.ios.set("/a", vault);
  h.duringPull = () => {
    throw new ApiError("no such vault", 403, "PT403");
  };
  assert.equal(await service.syncVaultNow("/a"), null);
  assert.equal(status.getStatus("/a").gone, true);
  h.duringPull = null;
  await service.stopSyncing("/a");
  h.createVault = async () => "scope-new";
  await service.startSyncing("/a", "Notes");
  assert.equal((await service.syncVaultNow("/a"))?.pulled, 0);
  assert.equal(JSON.parse(vault.state ?? "{}").scope, "scope-new");
  assert.equal(status.getStatus("/a").gone, undefined);
});

test("a sync uploads, records the time, and only a sync that wrote into the vault says so", async () => {
  const vault = new FakeIo();
  vault.note("a1");
  vault.state = state();
  h.ios.set("/a", vault);
  const told: string[] = [];
  const off = status.onApplied((v) => told.push(v));
  const report = await service.syncVaultNow("/a");
  assert.equal(report?.pushed, 1);
  assert.equal(status.getStatus("/a").state, "idle");
  assert.ok(status.getStatus("/a").at);
  assert.deepEqual(told, []); // nothing came from the server

  // another device's note arrives
  const other = new FakeIo();
  other.note("b2");
  other.state = state();
  h.ios.set("/b", other);
  await service.syncVaultNow("/b");
  await service.syncVaultNow("/a");
  assert.deepEqual(told, ["/b", "/a"]); // each vault got the other one's note
  off();
});

test("a picture over the limit is named in the status, which stays idle", async () => {
  const vault = new FakeIo();
  vault.note("a1", { body: "![](attachments/BigImage01.png)" });
  vault.images.set("BigImage01.png", "x".repeat(8_000_001));
  vault.state = state();
  h.ios.set("/a", vault);
  const report = await service.syncVaultNow("/a");
  assert.equal(report?.skippedImages, 1);
  assert.equal(status.getStatus("/a").state, "idle");
  assert.match(
    status.getStatus("/a").message ?? "",
    /One picture is over 6 MB/,
  );
  assert.match(messages.tooBigImages(3), /3 pictures are over 6 MB/);
  // a sync that finds nothing to do leaves the note where it is
  await service.syncVaultNow("/a");
  assert.match(
    status.getStatus("/a").message ?? "",
    /One picture is over 6 MB/,
  );
  // the next sync that does something else clears it
  vault.images.clear();
  vault.note("a1", { body: "no picture" });
  await service.syncVaultNow("/a");
  assert.equal(status.getStatus("/a").message, null);
});

test("a poll with nothing new is one head call and keeps the status", async () => {
  const vault = new FakeIo();
  vault.note("a1");
  vault.state = state();
  h.ios.set("/a", vault);
  await service.syncVaultNow("/a");
  const server = h.server as FakeServer;
  const pulls = h.pulls;
  server.heads = 0;
  const at = status.getStatus("/a").at ?? 0;
  const report = await service.syncVaultNow("/a", true);
  assert.deepEqual([report?.pulled, report?.pushed], [0, 0]);
  assert.deepEqual([server.heads, h.pulls], [1, pulls]);
  assert.equal(status.getStatus("/a").state, "idle");
  assert.ok((status.getStatus("/a").at ?? 0) >= at);

  // a change here makes the poll a real sync
  vault.note("a2");
  assert.equal((await service.syncVaultNow("/a", true))?.pushed, 1);
});

test("a poll during a sync adds no pass, a call that is not a poll does", async () => {
  const vault = new FakeIo();
  vault.state = state();
  h.ios.set("/a", vault);
  const first = service.syncVaultNow("/a");
  assert.equal(service.syncVaultNow("/a", true), first);
  await first;
  assert.equal(h.pulls, 1);
});

test("a long sync puts how far it is into the status, and the sentence for each phase is right", async () => {
  const vault = new FakeIo();
  for (let i = 0; i < 250; i++) vault.note(`n${i}`);
  vault.state = state();
  h.ios.set("/a", vault);
  const seen: (string | null)[] = [];
  const off = status.subscribeStatus(() =>
    seen.push(status.getStatus("/a").message),
  );
  await service.syncVaultNow("/a");
  off();
  assert.ok(seen.includes("Sending 100 of 250…"));
  assert.equal(status.getStatus("/a").message, null);
  assert.equal(
    messages.progressText({ phase: "receiving", done: 100, total: 250 }),
    "Receiving 40%…",
  );
  assert.equal(
    messages.progressText({ phase: "receiving", done: 250, total: 250 }),
    "Receiving 99%…",
  );
});

test("a call during a sync asks for one more pass, not a second run", async () => {
  const vault = new FakeIo();
  vault.state = state();
  h.ios.set("/a", vault);
  const first = service.syncVaultNow("/a");
  const second = service.syncVaultNow("/a");
  assert.equal(first, second);
  await first;
  assert.equal(h.pulls, 2); // the pass the second call asked for
});

test("the listeners get the report of a sync that wrote into the vault, and a kept pair of versions has a sentence", async () => {
  const a = new FakeIo();
  a.state = state();
  h.ios.set("/a", a);
  const b = new FakeIo();
  b.note("b1");
  b.state = state();
  h.ios.set("/b", b);
  const pulled: number[] = [];
  const off = status.onApplied((_v, report) => pulled.push(report.pulled));
  await service.syncVaultNow("/b");
  await service.syncVaultNow("/a");
  off();
  assert.deepEqual(pulled, [1]);
  assert.match(
    messages.conflictCopies(1),
    /^A note had the same words changed on two devices/,
  );
  assert.match(
    messages.conflictCopies(3),
    /^3 notes had the same words changed on two devices/,
  );
});

test("each way a sync fails has a sentence", () => {
  assert.match(
    messages.explain(new ApiError("x", 402, "PT402")),
    /paid feature/,
  );
  assert.match(messages.explain(new ApiError("x", 403, "PT403")), /no longer/);
  assert.match(
    messages.explain(new ApiError("x", 413, "PT413")),
    /storage limit/,
  );
  assert.match(
    messages.explain(new ApiError("x", 429, "PT429")),
    /paused for a minute/,
  );
  assert.match(messages.explain(new Unreachable("boom")), /Could not reach/);
  // a file that is in use is not the network's fault
  assert.match(
    messages.explain("failed to open file: Access is denied. (os error 5)"),
    /on this device/,
  );
});

test("starting to sync makes a server vault once, and a free account is refused before anything is kept", async () => {
  const vault = new FakeIo();
  h.ios.set("/a", vault);
  h.createVault = async () => {
    throw new ApiError("paid", 402, "PT402");
  };
  await assert.rejects(service.startSyncing("/a", "Notes"), ApiError);
  assert.equal(vault.state, null);

  h.createVault = async () => "scope-9";
  await service.startSyncing("/a", "Notes");
  assert.equal(JSON.parse(vault.state ?? "{}").scope, "scope-9");
  h.createVault = async () => {
    throw new Error("must not make a second vault");
  };
  await service.startSyncing("/a", "Notes"); // already syncing: nothing happens
  assert.equal(await service.pairedScope("/a"), "scope-9");

  await service.stopSyncing("/a");
  assert.equal(await service.pairedScope("/a"), null);
});

test("deleting the synced copy of a vault removes it from the server and stops syncing it here, and the notes stay", async () => {
  const vault = new FakeIo();
  vault.state = state("sc");
  h.ios.set("/a", vault);
  await service.deleteSyncedCopy("/a", "sc");
  assert.deepEqual(h.deletedVaults, ["sc"]);
  assert.equal(await service.pairedScope("/a"), null);
  assert.equal(h.signedIn, true); // only the vault, not the account
});

test("deleting a vault everywhere reaches its copy on the account, also one still to download, and changes nothing when that fails", async () => {
  const vault = new FakeIo();
  vault.state = state("sc");
  h.ios.set("/a", vault);
  h.deleteVault = async () => {
    throw new Unreachable("offline");
  };
  await assert.rejects(service.deleteFromAccount("/a"), Unreachable);
  assert.equal(await service.pairedScope("/a"), "sc");
  // deleted on another device meanwhile: that is what was asked for
  h.deleteVault = async () => {
    throw new ApiError("no such vault", 403, "PT403");
  };
  await service.deleteFromAccount("/a");
  assert.equal(await service.pairedScope("/a"), null);
  h.deleteVault = null;
  service.expectDownload("/new", "waiting");
  await service.deleteFromAccount("/new");
  await service.deleteFromAccount("/never-synced");
  assert.deepEqual(h.deletedVaults, ["waiting"]);
});

test("deleting the account stops every vault syncing and signs out, and a refusal changes nothing here", async () => {
  const a = new FakeIo();
  const b = new FakeIo();
  a.state = state("sa");
  b.state = state("sb");
  h.ios.set("/a", a);
  h.ios.set("/b", b);
  h.deleteAccount = async () => {
    throw new ApiError("stop sharing your vaults first", 409, "PT409");
  };
  await assert.rejects(service.deleteAccount(["/a", "/b"]), ApiError);
  assert.equal(await service.pairedScope("/a"), "sa");
  assert.equal(await service.pairedScope("/b"), "sb");
  assert.equal(h.signedIn, true);

  h.deleteAccount = async () => {};
  await service.deleteAccount(["/a", "/b"]);
  assert.equal(await service.pairedScope("/a"), null);
  assert.equal(await service.pairedScope("/b"), null);
  assert.equal(h.signedIn, false);
});

test("a folder that waits for a download gets its state at the first sync, once", async () => {
  const vault = new FakeIo();
  h.ios.set("/new", vault);
  service.expectDownload("/new", "scope-7");
  await service.syncVaultNow("/new");
  assert.equal(JSON.parse(vault.state ?? "{}").scope, "scope-7");
  await service.stopSyncing("/new");
  assert.equal(await service.syncVaultNow("/new"), null); // not made again
  assert.equal(vault.state, null);
});

test("switching sync off while one runs stops it: nothing is written into the vault or sent after that, and it stays off", async () => {
  const other = new FakeIo();
  other.note("b1");
  other.state = state();
  h.ios.set("/b", other);
  await service.syncVaultNow("/b");

  const vault = new FakeIo();
  vault.note("a1");
  vault.state = state();
  h.ios.set("/a", vault);
  h.duringPull = () => service.stopSyncing("/a");
  assert.equal(await service.syncVaultNow("/a"), null);
  assert.equal(vault.state, null);
  assert.equal(vault.files.size, 1); // b1 did not come any more
  assert.equal((h.server as FakeServer).docs.has("a1"), false);
  assert.deepEqual(status.getStatus("/a"), {
    state: "idle",
    at: null,
    message: null,
  });

  // switched on again while the stopped run is still going: the new run is a run of its own
  vault.state = state();
  let again: Promise<unknown> | undefined;
  h.duringPull = async () => {
    h.duringPull = null;
    await service.stopSyncing("/a");
    vault.state = state();
    again = service.syncVaultNow("/a");
  };
  assert.equal(await service.syncVaultNow("/a"), null);
  await again;
  assert.equal(vault.files.size, 2);
  assert.equal(status.getStatus("/a").state, "idle");
  assert.ok(status.getStatus("/a").at);
});

test("a folder that waits for a download counts as waiting until its state is written", async () => {
  const vault = new FakeIo();
  const seen: (string | null)[] = [];
  vault.writeState = async (t) => {
    seen.push(service.downloadScope("/new"));
    vault.state = t;
  };
  h.ios.set("/new", vault);
  service.expectDownload("/new", "scope-8");
  await service.syncVaultNow("/new");
  assert.equal(seen[0], "scope-8");
  assert.equal(service.downloadScope("/new"), null);
});

test("a sync state that cannot be read is an error, never a vault that does not sync", async () => {
  const vault = new FakeIo();
  vault.readState = async () => {
    throw new Error("locked");
  };
  h.ios.set("/a", vault);
  let made = 0;
  h.createVault = async () => `scope-${++made}`;
  await assert.rejects(service.startSyncing("/a", "A"), /locked/);
  await assert.rejects(service.scopeHere("/a"), /locked/);
  assert.equal(made, 0);
  await service.syncVaultNow("/a");
  assert.equal(status.getStatus("/a").state, "error");
});

test("the diagnostics log has a sync that did something and each failure, but not a poll that found nothing", async () => {
  clearSyncLog();
  const vault = new FakeIo();
  vault.note("a1");
  vault.state = state("sx");
  h.ios.set("/a", vault);
  await service.syncVaultNow("/a");
  assert.match(recentSyncs()[0].outcome, /^pulled 0, pushed 1/);
  assert.equal(recentSyncs()[0].scope, "sx");
  await service.syncVaultNow("/a", true); // nothing changed
  assert.equal(recentSyncs().length, 1);

  h.signedIn = false;
  await service.syncVaultNow("/a");
  assert.equal(recentSyncs()[0].outcome, "error signed out");
  assert.match(
    messages.failureCode(new ApiError("x", 403, "PT403")),
    /HTTP 403, PT403/,
  );
  assert.doesNotMatch(
    messages.failureCode(new Error("C:/Users/jesse/secret")),
    /secret|jesse/,
  );
});

test("a full sync asks the server to collect unused pictures at most every 12 hours, and a poll never does", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
    const server = h.server as FakeServer;
    const quiet = new FakeIo();
    quiet.state = state("collect-quiet");
    h.ios.set("/quiet", quiet);
    await service.syncVaultNow("/quiet", true); // a poll that finds nothing
    assert.equal(server.collects, 0);

    const vault = new FakeIo();
    vault.note("a1");
    vault.state = state("collect-scope");
    h.ios.set("/a", vault);
    await service.syncVaultNow("/a");
    assert.equal(server.collects, 1);
    await service.syncVaultNow("/a");
    assert.equal(server.collects, 1); // the server would refuse it as well
    vi.setSystemTime(new Date("2026-12-04T21:00:00Z"));
    await service.syncVaultNow("/a");
    assert.equal(server.collects, 1);
    vi.setSystemTime(new Date("2026-12-04T23:00:00Z"));
    await service.syncVaultNow("/a");
    assert.equal(server.collects, 2);

    // a server that refuses (an older one has no such function) does not turn a good sync into an error
    const remote = server.remote.bind(server);
    server.remote = () => ({
      ...remote(),
      collectBlobs: async () => {
        server.collects++;
        throw new Error("404");
      },
    });
    vi.setSystemTime(new Date("2026-12-05T23:00:00Z"));
    await service.syncVaultNow("/a");
    assert.equal(server.collects, 3);
    assert.equal(status.getStatus("/a").state, "idle");
  } finally {
    vi.useRealTimers();
  }
});

/** The notes of a vault in memory: title and text of each live file */
const notesOf = (io: FakeIo) =>
  [...io.files]
    .filter(([p]) => p.endsWith(".md") && !p.startsWith(".trash/"))
    .map(([, f]) => parseNoteFile(f.text))
    .map((n) => ({ title: n.title, body: n.body }))
    .sort((a, b) => a.title.localeCompare(b.title));

test("a folder that waits for a download can be asked about until its first sync", async () => {
  service.expectDownload("/wait", "scope-w");
  assert.equal(service.downloadScope("/wait"), "scope-w");
  assert.equal(service.downloadScope("/other"), null);
  h.ios.set("/wait", new FakeIo());
  await service.syncVaultNow("/wait");
  assert.equal(service.downloadScope("/wait"), null);
});

test("joining a vault that has notes merges it with the account's: nothing is deleted and a clash keeps both texts", async () => {
  const a = new FakeIo();
  a.note("n1");
  a.note("n2");
  a.state = state("acct");
  h.ios.set("/a", a);
  await service.syncVaultNow("/a");

  const b = new FakeIo();
  b.note("n2", { body: "written on the other device" }); // the same note, other words
  b.note("n3");
  h.ios.set("/b", b);
  await service.joinVault("/b", "acct");
  assert.equal(JSON.parse(b.state ?? "{}").scope, "acct");
  await service.syncVaultNow("/b");
  await service.syncVaultNow("/a");

  const expected = [
    { title: "Note n1", body: "body of n1" },
    { title: "Note n2", body: "written on the other device" },
    { title: "Note n2 (conflict copy)", body: "body of n2" },
    { title: "Note n3", body: "body of n3" },
  ];
  assert.deepEqual(notesOf(b), expected);
  assert.deepEqual(notesOf(a), expected); // the other device has all of it too
});

test("joining a copy of the same notes makes no conflict copies", async () => {
  const a = new FakeIo();
  a.note("n1");
  a.state = state("acct");
  h.ios.set("/a", a);
  await service.syncVaultNow("/a");
  const b = new FakeIo();
  b.note("n1");
  h.ios.set("/b", b);
  await service.joinVault("/b", "acct");
  const report = await service.syncVaultNow("/b");
  assert.equal(report?.copies, 0);
  assert.deepEqual(notesOf(b), [{ title: "Note n1", body: "body of n1" }]);
});

test("joining does nothing to a vault that syncs already", async () => {
  const b = new FakeIo();
  b.state = state("mine");
  h.ios.set("/b", b);
  await service.joinVault("/b", "acct");
  assert.equal(JSON.parse(b.state ?? "{}").scope, "mine");
});

test("joining is refused before anything is written when the account is not on the paid plan", async () => {
  h.headError = new ApiError("paid", 402, "PT402");
  const b = new FakeIo();
  b.note("n1");
  h.ios.set("/b", b);
  await assert.rejects(service.joinVault("/b", "acct"), ApiError);
  assert.equal(b.state, null);
});
