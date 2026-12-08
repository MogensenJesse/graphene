// src/lib/sync/serviceShares.test.ts
// The service over two accounts and one in-memory cloud that has the server's rules for shares (membership, PT410 for someone who
// is not in a share any more, PT411 when the owner's plan ended, PT402 for one's own): a folder is shared and joined, the notes go both
// ways, and what the service does when a share is taken away, closed, renamed on disk, or used from another account.
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";
import { changeIndex, changeTasks, readIndex, readTasks } from "../taskFiles";
import { addList, makeTask } from "../taskStore";
import { FakeIo } from "./fakeIo";
import { FakeServer } from "./fakeServer";

const h = vi.hoisted(() => ({
  user: "ann",
  ios: new Map<string, unknown>(),
  cloud: undefined as unknown,
}));

vi.mock("./account", () => ({
  getSession: () =>
    h.user ? { userId: h.user, email: `${h.user}@example.org` } : null,
  leave: async () => {
    h.user = "";
  },
  api: () => (h.cloud as { api(user: string): unknown }).api(h.user),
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
type Remote = import("./types").Remote;
type Invitation = import("./neonApi").Invitation;
const service = await import("./service");

type Role = "owner" | "editor";

/** The server's rules for shares, as far as the app can tell them apart: who is in, who was, whose plan is paid. */
class Cloud {
  servers = new Map<string, FakeServer>();
  names = new Map<string, string>();
  kinds = new Map<string, "vault" | "share">();
  members = new Map<string, Map<string, Role>>();
  gone = new Map<string, Set<string>>();
  paid = new Set(["ann", "ben", "cat"]);
  invites = new Map<string, { scope: string; email: string; from: string }>();
  accepted: string[] = [];
  n = 0;

  private fail(code: string, message: string): never {
    throw new ApiError(message, Number(code.slice(2)), code);
  }

  private make(kind: "vault" | "share", name: string, user: string) {
    if (!this.paid.has(user)) this.fail("PT402", "sync is a paid feature");
    const id = `${kind}-${++this.n}`;
    this.servers.set(id, new FakeServer());
    this.names.set(id, name);
    this.kinds.set(id, kind);
    this.members.set(id, new Map([[user, "owner"]]));
    return id;
  }

  /** `require_member`: in, or PT410 / PT403; the owner's plan (PT411 for the others) and the caller's own (PT402). */
  check(scope: string, user: string) {
    const members = this.members.get(scope);
    if (!members?.has(user))
      this.fail(
        this.gone.get(scope)?.has(user) ? "PT410" : "PT403",
        "not a member",
      );
    const owner = [...members].find(([, r]) => r === "owner")?.[0] ?? "";
    if (!this.paid.has(owner))
      this.fail(user === owner ? "PT402" : "PT411", "the owner's plan ended");
    if (!this.paid.has(user)) this.fail("PT402", "sync is a paid feature");
  }

  private drop(scope: string, user: string) {
    this.members.get(scope)?.delete(user);
    const gone = this.gone.get(scope) ?? new Set<string>();
    gone.add(user);
    this.gone.set(scope, gone);
  }

  // What the owner does (the app's own calls for these are in the service; the tests call the server's side of them directly)
  invite(scope: string, email: string, from: string) {
    const id = `invite-${++this.n}`;
    this.invites.set(id, { scope, email, from });
    return id;
  }
  invitationsFor(user: string): Invitation[] {
    return [...this.invites]
      .filter(
        ([id, i]) =>
          i.email === `${user}@example.org` && !this.accepted.includes(id),
      )
      .map(([id, i]) => ({
        id,
        share: this.names.get(i.scope) ?? "",
        from: i.from,
        created_at: "2026-12-08T00:00:00Z",
      }));
  }
  remove(scope: string, user: string) {
    this.drop(scope, user);
  }

  api(user: string) {
    return {
      createVault: async (name: string) => this.make("vault", name, user),
      createShare: async (name: string) => this.make("share", name, user),
      acceptInvite: async (id: string) => {
        const inv = this.invites.get(id);
        if (!inv || inv.email !== `${user}@example.org`)
          this.fail("PT404", "no such invitation");
        this.members.get(inv.scope)?.set(user, "editor");
        this.accepted.push(id);
        this.calls.push("accept");
        return inv.scope;
      },
      leaveShare: async (scope: string) => {
        this.check(scope, user);
        this.drop(scope, user);
      },
      stopSharing: async (scope: string) => {
        for (const m of [...(this.members.get(scope)?.keys() ?? [])])
          this.drop(scope, m);
      },
      deleteAccount: async () => {},
      deleteVault: async () => {},
      listScopes: async () =>
        [...this.members]
          .filter(([, m]) => m.has(user))
          .map(([id, m]) => ({
            id,
            kind: this.kinds.get(id) as "vault" | "share",
            name: this.names.get(id) ?? "",
            role: m.get(user) as Role,
            head: 0,
          })),
      remote: (scope: string): Remote => {
        const inner = this.servers.get(scope)?.remote();
        if (!inner) this.fail("PT403", "no such vault");
        const guarded = Object.fromEntries(
          Object.entries(inner).map(([name, fn]) => [
            name,
            async (...args: unknown[]) => {
              this.check(scope, user);
              return (fn as (...a: unknown[]) => unknown)(...args);
            },
          ]),
        );
        return guarded as unknown as Remote;
      },
    };
  }
  calls: string[] = [];
}

let cloud: Cloud;

beforeEach(() => {
  h.user = "ann";
  h.ios.clear();
  cloud = new Cloud();
  h.cloud = cloud;
  // a note's id in the file name, as the real files have it
});

const as = async <T>(user: string, job: () => Promise<T>): Promise<T> => {
  h.user = user;
  return job();
};
const sync = (user: string, vault: string) =>
  as(user, () => service.syncVaultNow(vault));

/** A vault of `user` that syncs. */
async function vaultOf(user: string, path: string) {
  const io = new FakeIo();
  h.ios.set(path, io);
  await as(user, () => service.startSyncing(path, `${user}'s vault`));
  await service.syncVaultNow(path);
  return io;
}

const live = (server: FakeServer | undefined) =>
  [...(server?.docs.values() ?? [])]
    .filter((d) => d.kind === "note" && !d.deleted)
    .map((d) => d.id)
    .sort();
const filesIn = (io: FakeIo, dir: string) =>
  [...io.files.keys()]
    .filter((p) => p.startsWith(`${dir}/`))
    .map((p) => /-([A-Za-z0-9_]+)\.md$/.exec(p)?.[1])
    .sort();
const personalOf = (vault: string) =>
  JSON.parse((h.ios.get(vault) as FakeIo).state ?? "{}").scope as string;

/** Ann has "Plans" with a1 and a2 and a note a0 outside it; it is shared, and Ben has joined it as "From Ann". */
async function annAndBen() {
  const ann = await vaultOf("ann", "/ann");
  const ben = await vaultOf("ben", "/ben");
  ann.folderList.add("Plans");
  ann.note("a1", {}, "Plans");
  ann.note("a2", {}, "Plans");
  ann.note("a0");
  await sync("ann", "/ann");
  const share = await as("ann", () =>
    service.shareFolder("/ann", "Plans", "Plans"),
  );
  await sync("ann", "/ann");
  const invite = cloud.invite(share, "ben@example.org", "ann");
  const [inv] = cloud.invitationsFor("ben");
  assert.equal(inv.id, invite);
  await as("ben", () => service.acceptInvitation("/ben", inv, "From Ann"));
  await sync("ben", "/ben");
  return { ann, ben, share };
}

test("a shared folder leaves the person's own scope for the share's, and the one who joins gets it as a folder of their own", async () => {
  const { ann, ben, share } = await annAndBen();
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["a0"]);
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1", "a2"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), []);
  assert.equal((await service.listShares("/ben"))[0].role, "editor");
  assert.equal((await service.listShares("/ann"))[0].role, "owner");
});

test("a note edited or added in a share reaches the other member, and one added outside it does not", async () => {
  const { ann, ben, share } = await annAndBen();
  ben.note("a1", { body: "edited by ben" }, "From Ann");
  ben.note("b1", {}, "From Ann");
  ben.note("b0"); // Ben's own
  await sync("ben", "/ben");
  await sync("ann", "/ann");
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2", "b1"]);
  assert.match(
    [...ann.files].find(([p]) => p.includes("-a1.md"))?.[1].text ?? "",
    /edited by ben/,
  );
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2", "b1"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), ["b0"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["a0"]);
});

test("sharing most of a vault is not taken for a wiped vault", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  for (let i = 0; i < 12; i++) ann.note(`p${i}`, {}, "Plans");
  ann.note("out");
  await sync("ann", "/ann");
  const share = await as("ann", () =>
    service.shareFolder("/ann", "Plans", "Plans"),
  );
  assert.ok(await sync("ann", "/ann"));
  assert.equal(service.getStatus("/ann").state, "idle");
  assert.equal(live(cloud.servers.get(share)).length, 12);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["out"]);
});

test("a member who was removed lets go of the share: the folder is theirs, goes into their own scope, and they are told", async () => {
  const { ben, share } = await annAndBen();
  cloud.remove(share, "ben");
  assert.ok(await sync("ben", "/ben")); // not a failure
  assert.deepEqual(await service.listShares("/ben"), []);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1", "a2"]);
  assert.match(
    service.getStatus("/ben").message ?? "",
    /not in "Plans" any more/,
  );
  assert.equal(service.getStatus("/ben").state, "idle");
  // the next run, which the service asked for itself, sent the folder's notes to Ben's own scope
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), ["a1", "a2"]);
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2"]); // and the share is as it was
});

test("when the owner's plan ends a member lets go of the share and is told whose plan it was; the owner keeps it and is told to pay", async () => {
  const { ann, share } = await annAndBen();
  cloud.paid.delete("ann");
  assert.ok(await sync("ben", "/ben"));
  assert.deepEqual(await service.listShares("/ben"), []);
  assert.equal(
    service.getStatus("/ben").message,
    'ann\'s plan ended. "Plans" is now your own copy and is no longer shared.',
  );
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), ["a1", "a2"]);

  assert.equal(await sync("ann", "/ann"), null);
  assert.match(service.getShareStatus(share).message ?? "", /paid feature/);
  assert.equal((await service.listShares("/ann")).length, 1); // the mount stays
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);

  cloud.paid.add("ann"); // paying again brings the owner's share back as it was
  assert.ok(await sync("ann", "/ann"));
  assert.equal(service.getShareStatus(share).state, "idle");
});

test("a member whose own plan ended keeps the share mounted and syncs again when they pay", async () => {
  const { ben, share } = await annAndBen();
  cloud.paid.delete("ben");
  assert.equal(await sync("ben", "/ben"), null);
  assert.equal((await service.listShares("/ben")).length, 1);
  assert.match(service.getShareStatus(share).message ?? "", /paid feature/);
  ben.note("b1", {}, "From Ann");
  cloud.paid.add("ben");
  assert.ok(await sync("ben", "/ben"));
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2", "b1"]);
});

test("the owner stopping the share lets everyone go of it, the owner too", async () => {
  const { ann, ben, share } = await annAndBen();
  await as("ann", () => service.stopSharing("/ann", share));
  assert.deepEqual(await service.listShares("/ann"), []);
  await sync("ann", "/ann");
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), [
    "a0",
    "a1",
    "a2",
  ]);
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  assert.ok(await sync("ben", "/ben"));
  assert.deepEqual(await service.listShares("/ben"), []);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1", "a2"]);
});

test("a member leaving takes the share off their device and the server, and the owner's goes on", async () => {
  const { share } = await annAndBen();
  await as("ben", () => service.leaveShare("/ben", share));
  assert.deepEqual(await service.listShares("/ben"), []);
  assert.deepEqual(await service.listShares("/ann"), [
    { scope: share, kind: "folder", at: "Plans", name: "Plans", role: "owner" },
  ]);
  assert.ok(await sync("ann", "/ann"));
});

test("a shared folder that is renamed by the app stays shared; one renamed by another program stops its sync and loses nothing", async () => {
  const { ann, share } = await annAndBen();
  await ann.renameFolder("Plans", "Team");
  await service.folderMoved("/ann", "Plans", "Team");
  assert.equal((await service.listShares("/ann"))[0].at, "Team");
  assert.ok(await sync("ann", "/ann"));
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2"]);

  await ann.renameFolder("Team", "Elsewhere"); // by something else
  assert.equal(await sync("ann", "/ann"), null);
  assert.match(
    service.getStatus("/ann").message ?? "",
    /"Team" is not in the vault/,
  );
  assert.equal(service.getShareStatus(share).state, "error");
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2"]); // not deleted for anyone
});

test("another account that signs in on the device does not sync the share and does not let go of it, even one the server says was removed from it", async () => {
  const { share } = await annAndBen();
  cloud.gone.set(share, new Set(["cat"])); // cat was in this share once: their call would say PT410
  assert.equal(await sync("cat", "/ann"), null);
  assert.equal((await service.listShares("/ann")).length, 1);
  assert.match(
    service.getStatus("/ann").message ?? "",
    /Could not|no longer has access/,
  );
});

test("an invitation is not accepted for a name that cannot be used, a folder that is there, or a place in another share", async () => {
  const { share } = await annAndBen();
  cloud.invite(share, "cat@example.org", "ann");
  const inv = cloud.invitationsFor("cat")[0];
  const cat = await vaultOf("cat", "/cat");
  cat.folderList.add("Taken");
  for (const folder of ["", "a//b", "../x", "Taken", "taken", "Missing/Sub"])
    await assert.rejects(
      as("cat", () => service.acceptInvitation("/cat", inv, folder)),
      service.ShareError,
      folder,
    );
  assert.equal(cloud.calls.filter((c) => c === "accept").length, 1); // only Ben's, at the start
  await as("cat", () => service.acceptInvitation("/cat", inv, "Mine"));
  await assert.rejects(
    as("ben", () =>
      service.acceptInvitation("/ben", { ...inv, id: "x" }, "From Ann/Inner"),
    ),
    service.ShareError,
  );
});

test("a folder can be shared once, and not inside or around another share", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("A");
  ann.folderList.add("A/B");
  ann.folderList.add("C");
  await as("ann", () => service.shareFolder("/ann", "A/B", "AB"));
  for (const folder of ["A/B", "A/B/D", "A", "Nowhere", ""])
    await assert.rejects(
      as("ann", () => service.shareFolder("/ann", folder, "x")),
      service.ShareError,
      folder,
    );
  await as("ann", () => service.shareFolder("/ann", "C", "C"));
  assert.equal((await service.listShares("/ann")).length, 2);
});

test("a free account cannot share, and nothing is left on the device", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  cloud.paid.delete("ann");
  await assert.rejects(
    as("ann", () => service.shareFolder("/ann", "Plans", "Plans")),
    ApiError,
  );
  assert.deepEqual(await service.listShares("/ann"), []);
});

test("a share that cannot be written down on this device is not left on the server", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  ann.shareDisk.write = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(
    as("ann", () => service.shareFolder("/ann", "Plans", "Plans")),
    /disk full/,
  );
  const [share] = [...cloud.kinds].filter(([, k]) => k === "share");
  assert.equal(cloud.members.get(share[0])?.size, 0);
  assert.deepEqual(await service.listShares("/ann"), []);
});

test("a task list is shared as its own scope, and the one who joins gets a list of their own for it", async () => {
  const ann = await vaultOf("ann", "/ann");
  const ben = await vaultOf("ben", "/ben");
  await changeIndex(ann.tasks, "/ann", (i) =>
    addList(i, { id: "groceries", name: "Groceries" }),
  );
  await changeTasks(ann.tasks, "/ann", "groceries", () => [
    makeTask({ id: "t1", title: "Milk", now: "2026-01-01T00:00:00.000Z" }),
  ]);
  await sync("ann", "/ann");
  await assert.rejects(
    as("ann", () => service.shareList("/ann", "tasks", "Tasks")),
    service.ShareError,
  );
  const share = await as("ann", () =>
    service.shareList("/ann", "groceries", "Groceries"),
  );
  await sync("ann", "/ann");
  cloud.invite(share, "ben@example.org", "ann");
  await as("ben", () =>
    service.acceptInvitation(
      "/ben",
      cloud.invitationsFor("ben")[0],
      "Shopping",
    ),
  );
  await sync("ben", "/ben");
  assert.deepEqual(
    (await readIndex(ben.tasks, "/ben")).lists
      .filter((l) => l.id !== "tasks")
      .map((l) => [l.id, l.name]),
    [["groceries", "Shopping"]],
  );
  assert.equal(
    (await readTasks(ben.tasks, "/ben", "groceries"))[0].title,
    "Milk",
  );
  assert.deepEqual((await service.listShares("/ben"))[0].kind, "list");

  await changeTasks(ben.tasks, "/ben", "groceries", (t) => [
    ...t,
    makeTask({ id: "t2", title: "Eggs", now: "2026-01-02T00:00:00.000Z" }),
  ]);
  await sync("ben", "/ben");
  await sync("ann", "/ann");
  assert.deepEqual(
    (await readTasks(ann.tasks, "/ann", "groceries"))
      .map((t) => t.title)
      .sort(),
    ["Eggs", "Milk"],
  );
});

test("a note deleted for good in a share is put back by pushing its last text, and a second try on the old revision is refused", async () => {
  const { ann, ben, share } = await annAndBen();
  for (const path of [...ann.files.keys()])
    if (path.startsWith("Plans/") && path.includes("-a1.md"))
      ann.files.delete(path);
  await sync("ann", "/ann");
  await sync("ben", "/ben");
  assert.deepEqual(filesIn(ben, "From Ann"), ["a2"]);
  const gone = cloud.servers.get(share)?.docs.get("a1");
  assert.ok(gone?.deleted);
  const entry = {
    id: "a1",
    kind: "note" as const,
    rev: gone.rev,
    from_rev: gone.rev - 1,
    title: "Note a1",
    deleted_at: "2026-12-08T00:00:00Z",
    deleted_by: "ann",
    size: 1,
  };
  await as("ben", () => service.restoreDeleted(share, entry));
  await sync("ann", "/ann");
  await sync("ben", "/ben");
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1", "a2"]);
  await assert.rejects(
    as("ben", () => service.restoreDeleted(share, entry)),
    service.ShareError,
  );
});

test("deleting the account lets go of every share of the vaults", async () => {
  await annAndBen();
  await as("ann", () => service.deleteAccount(["/ann"]));
  assert.deepEqual(await service.listShares("/ann"), []);
  assert.equal(h.user, "");
});
