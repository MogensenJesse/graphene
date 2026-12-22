// The service over two accounts and one in-memory cloud that has the server's rules for shares (membership, PT410 for someone who
// is not in a share any more, PT411 when the owner's plan ended, PT402 for one's own): a folder is shared and joined, the notes go both
// ways, and what the service does when a share is taken away, closed, renamed on disk, or used from another account.
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";
import { parseNoteFile, serializeItem } from "../fileFormat";
import {
  changeIndex,
  changeTasks,
  readIndex,
  readTasks,
} from "../tasks/taskFiles";
import { addList, makeTask } from "../tasks/taskStore";
import { mulberry32 } from "../testRng";
import { itemFileName } from "../vault/itemPaths";
import { parseNotePayload } from "./payload";
import { addDirs, edit, FakeIo, move, PartIo } from "./testing/fakeIo";
import { FakeServer } from "./testing/fakeServer";

const h = vi.hoisted(() => ({
  user: "ann",
  ios: new Map<string, unknown>(),
  cloud: undefined as unknown,
}));

vi.mock("./account", () => ({
  getSession: () =>
    h.user ? { userId: h.user, email: `${h.user}@example.org` } : null,
  choseSignOut: () => false,
  syncToken: async () => "token",
  leave: async () => {
    h.user = "";
  },
  api: () => (h.cloud as { api(user: string): unknown }).api(h.user),
}));
vi.mock("./inviteMail", () => ({ mailInvitation: async () => true }));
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
const service = {
  ...(await import("./service")),
  ...(await import("./shareService")),
};
const messages = await import("./syncMessages");
const status = await import("./syncStatus");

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
      invite: async (scope: string, email: string) => {
        this.check(scope, user);
        if (!email.includes("@")) this.fail("PT400", "that is not an address");
        return this.invite(scope, email, user);
      },
      listMembers: async (scope: string) => {
        this.check(scope, user);
        return {
          members: [...(this.members.get(scope) ?? [])].map(([id, role]) => ({
            user_id: id,
            email: `${id}@example.org`,
            name: id,
            role,
            you: id === user,
          })),
          invites: [...this.invites]
            .filter(
              ([id, i]) => i.scope === scope && !this.accepted.includes(id),
            )
            .map(([id, i]) => ({ id, email: i.email, created_at: "" })),
        };
      },
      removeMember: async (scope: string, who: string) => {
        this.check(scope, user);
        this.drop(scope, who);
      },
      cancelInvite: async (id: string) => {
        this.invites.delete(id);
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
  service.resetAutoShares();
  h.user = "ann";
  h.ios.clear();
  cloud = new Cloud();
  h.cloud = cloud;
});

const as = async <T>(user: string, job: () => Promise<T>): Promise<T> => {
  h.user = user;
  return job();
};
const sync = (user: string, vault: string) =>
  as(user, () => service.syncVaultNow(vault));

/** A vault of `user` that syncs. */
async function vaultOf(user: string, path: string, io: FakeIo = new FakeIo()) {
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
  assert.equal(status.getStatus("/ann").state, "idle");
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
    status.getStatus("/ben").message ?? "",
    /not in "Plans" any more/,
  );
  assert.equal(status.getStatus("/ben").state, "idle");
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
    status.getStatus("/ben").message,
    'ann\'s plan ended. "Plans" is now your own copy and is no longer shared.',
  );
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), ["a1", "a2"]);

  assert.equal(await sync("ann", "/ann"), null);
  assert.match(status.getShareStatus(share).message ?? "", /paid feature/);
  assert.equal((await service.listShares("/ann")).length, 1); // the mount stays
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);

  cloud.paid.add("ann"); // paying again brings the owner's share back as it was
  assert.ok(await sync("ann", "/ann"));
  assert.equal(status.getShareStatus(share).state, "idle");
});

test("a member whose own plan ended keeps the share mounted and syncs again when they pay", async () => {
  const { ben, share } = await annAndBen();
  cloud.paid.delete("ben");
  assert.equal(await sync("ben", "/ben"), null);
  assert.equal((await service.listShares("/ben")).length, 1);
  assert.match(status.getShareStatus(share).message ?? "", /paid feature/);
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
    status.getStatus("/ann").message ?? "",
    /"Team" is not in the vault/,
  );
  assert.equal(status.getShareStatus(share).state, "error");
  assert.deepEqual(live(cloud.servers.get(share)), ["a1", "a2"]); // not deleted for anyone
});

test("what came for the vault is told to the open screen even when one of its shares failed", async () => {
  const { ann, ben } = await annAndBen();
  const other = new FakeIo();
  h.ios.set("/ben2", other);
  service.expectDownload("/ben2", personalOf("/ben"));
  await sync("ben", "/ben2");
  other.note("b9");
  await sync("ben", "/ben2");
  assert.ok(ann);
  // the shared folder is gone from this disk: the share stops, the rest does not
  for (const p of [...ben.files.keys()])
    if (p.startsWith("From Ann/")) ben.files.delete(p);
  ben.folderList.delete("From Ann");
  const told: string[] = [];
  const off = status.onApplied((v) => told.push(v));
  assert.equal(await sync("ben", "/ben"), null);
  off();
  assert.equal(status.getStatus("/ben").state, "error");
  assert.deepEqual(told, ["/ben"]);
});

test("another account that signs in on the device does not sync the share and does not let go of it, even one the server says was removed from it", async () => {
  const { share } = await annAndBen();
  cloud.gone.set(share, new Set(["cat"])); // cat was in this share once: their call would say PT410
  assert.equal(await sync("cat", "/ann"), null);
  assert.equal((await service.listShares("/ann")).length, 1);
  assert.match(
    status.getStatus("/ann").message ?? "",
    /no longer on the account/,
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
      messages.ShareError,
      folder,
    );
  assert.equal(cloud.calls.filter((c) => c === "accept").length, 1); // only Ben's, at the start
  await as("cat", () => service.acceptInvitation("/cat", inv, "Mine"));
  await assert.rejects(
    as("ben", () =>
      service.acceptInvitation("/ben", { ...inv, id: "x" }, "From Ann/Inner"),
    ),
    messages.ShareError,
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
      messages.ShareError,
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
    messages.ShareError,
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

/** A second device of `user`: it downloads their vault (the folders come, empty where a folder is a share). */
async function secondDevice(user: string, path: string, of: string) {
  const io = new FakeIo();
  h.ios.set(path, io);
  service.expectDownload(path, personalOf(of));
  await sync(user, path);
  return io;
}

const folderDoc = (vault: string) =>
  JSON.parse(
    cloud.servers.get(personalOf(vault))?.docs.get("folders")?.payload ?? "{}",
  ).folders as { name: string; share?: string }[];

test("a folder share is set up by itself on the owner's other device, and the link stays in the folder list through its syncs", async () => {
  const { share } = await annAndBen();
  assert.equal(folderDoc("/ann").find((f) => f.name === "Plans")?.share, share);
  const phone = await secondDevice("ann", "/phone", "/ann");
  assert.deepEqual(await service.listShares("/phone"), []);
  assert.equal((await sync("ann", "/phone")) !== null, true);
  assert.equal(folderDoc("/ann").find((f) => f.name === "Plans")?.share, share); // not erased by a device that has not set it up
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
  assert.deepEqual(await service.listShares("/phone"), [
    { scope: share, kind: "folder", at: "Plans", name: "Plans", role: "owner" },
  ]);
  await sync("ann", "/phone");
  assert.deepEqual(filesIn(phone, "Plans"), ["a1", "a2"]);
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 0); // once
});

test("a member's other device gets the share they accepted, in the folder they named", async () => {
  const { share } = await annAndBen();
  await sync("ben", "/ben");
  const phone = await secondDevice("ben", "/benphone", "/ben");
  assert.equal(await as("ben", () => service.autoSetUpShares("/benphone")), 1);
  const [mine] = await service.listShares("/benphone");
  assert.deepEqual(
    [mine.scope, mine.at, mine.role],
    [share, "From Ann", "editor"],
  );
  await sync("ben", "/benphone");
  assert.deepEqual(filesIn(phone, "From Ann"), ["a1", "a2"]);
});

test("the automatic set-up never goes into a folder that has notes, and leaves a share the person turned down on this device", async () => {
  const { share } = await annAndBen();
  const phone = await secondDevice("ann", "/phone", "/ann");
  phone.note("mine", {}, "Plans");
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 0);
  assert.deepEqual(await service.listShares("/phone"), []);

  phone.files.clear();
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
  await as("ann", () => service.keepAsCopy("/phone", share));
  assert.deepEqual(await service.listShares("/phone"), []);
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 0);
  assert.deepEqual(await service.listShares("/phone"), []);
  // "Set up here" is the person's own word: it works, and turns the share on again
  await as("ann", () =>
    service.setUpShare(
      "/phone",
      { id: share, kind: "share", name: "Plans", role: "owner", head: 0 },
      { folder: "Plans" },
    ),
  );
  await as("ann", () => service.detachShare("/phone", share));
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
});

test("a task list share is set up by itself on the owner's other device, which has the list from the task index", async () => {
  const ann = await vaultOf("ann", "/ann");
  await changeIndex(ann.tasks, "/ann", (i) =>
    addList(i, { id: "groceries", name: "Groceries" }),
  );
  await changeTasks(ann.tasks, "/ann", "groceries", () => [
    makeTask({ id: "t1", title: "Milk", now: "2026-01-01T00:00:00.000Z" }),
  ]);
  await sync("ann", "/ann");
  const share = await as("ann", () =>
    service.shareList("/ann", "groceries", "Groceries"),
  );
  await sync("ann", "/ann");
  const phone = await secondDevice("ann", "/phone", "/ann");
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
  assert.deepEqual((await service.listShares("/phone"))[0].scope, share);
  await sync("ann", "/phone");
  assert.equal(
    (await readTasks(phone.tasks, "/phone", "groceries"))[0].title,
    "Milk",
  );
});

test("a share that was stopped is not set up again anywhere, and a device that has no sync, or is signed out, sets nothing up", async () => {
  const { share } = await annAndBen();
  await secondDevice("ann", "/phone", "/ann");
  await as("ann", () => service.stopSharing("/ann", share));
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 0);
  assert.equal(await as("ann", () => service.autoSetUpShares("/nowhere")), 0);
  h.user = "";
  assert.equal(await service.autoSetUpShares("/phone"), 0);
});

const PLANS = { kind: "folder", id: "Plans", name: "Plans" } as const;

test("a folder is shared by inviting the first person, and the next invitation goes to the same share", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  ann.note("a1", {}, "Plans");
  await sync("ann", "/ann");
  const first = await as("ann", () =>
    service.shareWith("/ann", PLANS, "ben@example.org"),
  );
  const [mine] = await service.listShares("/ann");
  assert.deepEqual(
    [mine.scope, mine.at, mine.name, mine.role],
    [first.scope, "Plans", "Plans", "owner"],
  );
  assert.equal(cloud.invitationsFor("ben").length, 1); // a share with only a pending invitation is a share
  const next = await as("ann", () =>
    service.shareWith("/ann", PLANS, "cat@example.org"),
  );
  assert.equal(next.scope, first.scope);
  assert.equal((await service.listShares("/ann")).length, 1);
  assert.equal(cloud.invitationsFor("cat").length, 1);
  await sync("ann", "/ann");
  assert.deepEqual(live(cloud.servers.get(first.scope)), ["a1"]);
});

test("an invitation the server refuses leaves no share behind, and the folder is still the person's own", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  ann.note("a1", {}, "Plans");
  await sync("ann", "/ann");
  await assert.rejects(
    as("ann", () => service.shareWith("/ann", PLANS, "nobody")),
    ApiError,
  );
  assert.deepEqual(await service.listShares("/ann"), []);
  const [made] = [...cloud.kinds].filter(([, k]) => k === "share");
  assert.equal(cloud.members.get(made[0])?.size, 0); // ended again on the server
  await sync("ann", "/ann");
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["a1"]);
  // a share that was there before is not ended by a refusal
  const share = await as("ann", () =>
    service.shareWith("/ann", PLANS, "ben@example.org"),
  );
  await assert.rejects(
    as("ann", () => service.shareWith("/ann", PLANS, "nobody")),
    ApiError,
  );
  assert.equal((await service.listShares("/ann")).length, 1);
  assert.ok(cloud.members.get(share.scope)?.has("ann"));
});

test("a share that nobody but its owner is in or invited to ends, on every device, and one with a person in it does not", async () => {
  const { share } = await annAndBen(); // Ben is in
  assert.equal(
    await as("ann", () => service.endShareIfEmpty("/ann", share)),
    false,
  );
  cloud.invite(share, "cat@example.org", "ann"); // and Cat is invited
  cloud.remove(share, "ben");
  assert.equal(
    await as("ann", () => service.endShareIfEmpty("/ann", share)),
    false,
  );
  for (const id of [...cloud.invites.keys()]) cloud.invites.delete(id); // Cat's invitation is cancelled
  const phone = await secondDevice("ann", "/phone", "/ann");
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
  await sync("ann", "/phone"); // the notes come in
  assert.equal(
    await as("ann", () => service.endShareIfEmpty("/ann", share)),
    true,
  );
  assert.deepEqual(await service.listShares("/ann"), []);
  assert.ok(await sync("ann", "/phone")); // the other device lets go by itself
  assert.deepEqual(await service.listShares("/phone"), []);
  assert.deepEqual(filesIn(phone, "Plans"), ["a1", "a2"]); // and keeps the folder
  // a member does not end a share
  const again = await as("ann", () =>
    service.shareWith("/ann", PLANS, "ben@example.org"),
  );
  assert.equal(
    await as("ben", () => service.endShareIfEmpty("/ben", again.scope)),
    false,
  );
});

const NOTE = { kind: "note", id: "a1", name: "Plan" } as const;

/** Ann has "Plans" with a1 and a2; a1 is shared with Ben as a note, and Ben accepted it into "From Ann". */
async function annSharesANote() {
  const ann = await vaultOf("ann", "/ann");
  const ben = await vaultOf("ben", "/ben");
  ann.folderList.add("Plans");
  ann.note("a1", {}, "Plans");
  ann.note("a2", {}, "Plans");
  await sync("ann", "/ann");
  const sent = await as("ann", () =>
    service.shareWith("/ann", NOTE, "ben@example.org"),
  );
  await sync("ann", "/ann");
  const [inv] = cloud.invitationsFor("ben");
  await as("ben", () => service.acceptInvitation("/ben", inv, "From Ann"));
  await sync("ben", "/ben");
  return { ann, ben, share: sent.scope };
}

test("a note is shared by inviting: it leaves the person's own scope, stays where it is, and the one who joins gets it in a folder they named", async () => {
  const { ann, ben, share } = await annSharesANote();
  const server = cloud.servers.get(share);
  assert.equal(server?.docs.get("meta")?.kind, "meta");
  assert.deepEqual(live(server), ["a1"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["a2"]);
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1"]);
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), []);
  const [mine] = await service.listShares("/ann");
  assert.deepEqual([mine.kind, mine.at, mine.role], ["note", "a1", "owner"]);
  assert.equal((await service.listShares("/ben"))[0].kind, "note");

  // an edit goes both ways, and where the note is on a device is that device's own business
  edit(ben, "a1", "by ben");
  await sync("ben", "/ben");
  await sync("ann", "/ann");
  assert.match(
    [...ann.files].find(([p]) => p.includes("-a1.md"))?.[1].text ?? "",
    /by ben/,
  );
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  const seq = cloud.servers.get(share)?.seq;
  move(ben, "a1", "Elsewhere");
  await sync("ben", "/ben");
  await sync("ann", "/ann");
  assert.equal(cloud.servers.get(share)?.seq, seq);
  assert.deepEqual(filesIn(ben, "Elsewhere"), ["a1"]);
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
});

test("a note share ends when its last person goes: the note is the person's own again, and a member who is let go of it keeps a copy", async () => {
  const { ann, ben, share } = await annSharesANote();
  cloud.remove(share, "ben");
  assert.equal(
    await as("ann", () => service.endShareIfEmpty("/ann", share)),
    true,
  );
  assert.deepEqual(await service.listShares("/ann"), []);
  await sync("ann", "/ann");
  assert.deepEqual(live(cloud.servers.get(personalOf("/ann"))), ["a1", "a2"]);
  assert.deepEqual(filesIn(ann, "Plans"), ["a1", "a2"]);
  assert.ok(await sync("ben", "/ben")); // not in it any more: lets go
  assert.deepEqual(await service.listShares("/ben"), []);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a1"]);
  await sync("ben", "/ben");
  assert.deepEqual(live(cloud.servers.get(personalOf("/ben"))), ["a1"]);
});

test("a shared note deleted for good, by anyone, ends the share for everyone and takes the note off every device", async () => {
  const { ann, ben, share } = await annSharesANote();
  for (const [p] of [...ben.files])
    if (p.includes("-a1.md")) ben.files.delete(p);
  await sync("ben", "/ben");
  assert.deepEqual(await service.listShares("/ben"), []);
  await sync("ann", "/ann");
  assert.deepEqual(filesIn(ann, "Plans"), ["a2"]);
  assert.deepEqual(await service.listShares("/ann"), []);
  assert.equal(cloud.members.get(share)?.size, 0); // the owner ended it on the server
  assert.equal(await as("ben", () => service.autoSetUpShares("/ben")), 0);
});

test("a shared note is set up by itself on the owner's other device where the owner had it, and on a member's where they put it", async () => {
  const { share } = await annSharesANote();
  const phone = await secondDevice("ann", "/phone", "/ann");
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);
  const [mine] = await service.listShares("/phone");
  assert.deepEqual([mine.kind, mine.at, mine.scope], ["note", "a1", share]);
  await sync("ann", "/phone");
  assert.deepEqual(filesIn(phone, "Plans"), ["a1", "a2"]); // a2 is Ann's own, a1 came into the folder she had it in

  await sync("ben", "/ben");
  const benPhone = await secondDevice("ben", "/benphone", "/ben");
  assert.equal(await as("ben", () => service.autoSetUpShares("/benphone")), 1);
  await sync("ben", "/benphone");
  assert.deepEqual(filesIn(benPhone, "From Ann"), ["a1"]);
});

test("in an account with several vaults a shared note is set up only in the vault it is from, or where the person put it", async () => {
  const { share } = await annSharesANote();
  const work = await vaultOf("ann", "/annwork");
  assert.equal(await as("ann", () => service.autoSetUpShares("/annwork")), 0);
  assert.deepEqual(await service.listShares("/annwork"), []);
  await sync("ann", "/annwork");
  assert.deepEqual([...work.files.keys()], []);
  // a new device with both vaults: only the first one gets it
  await secondDevice("ann", "/workphone", "/annwork");
  assert.equal(await as("ann", () => service.autoSetUpShares("/workphone")), 0);
  await secondDevice("ann", "/phone", "/ann");
  assert.equal(await as("ann", () => service.autoSetUpShares("/phone")), 1);

  // a member: the folder list of the vault they put it in names its place
  await sync("ben", "/ben");
  await vaultOf("ben", "/benwork");
  assert.equal(await as("ben", () => service.autoSetUpShares("/benwork")), 0);
  await secondDevice("ben", "/benphone", "/ben");
  assert.equal(await as("ben", () => service.autoSetUpShares("/benphone")), 1);
  assert.equal((await service.listShares("/benphone"))[0].scope, share);
});

test("a shared list is only ever set up on its own list: another one would send that list's tasks to everyone in the share", async () => {
  const ann = await vaultOf("ann", "/ann");
  await changeIndex(ann.tasks, "/ann", (i) =>
    addList(addList(i, { id: "groceries", name: "Groceries" }), {
      id: "secret",
      name: "Secret",
    }),
  );
  await changeTasks(ann.tasks, "/ann", "secret", () => [
    makeTask({ id: "s1", title: "Gift", now: "2026-01-01T00:00:00.000Z" }),
  ]);
  await sync("ann", "/ann");
  const share = await as("ann", () =>
    service.shareList("/ann", "groceries", "Groceries"),
  );
  await sync("ann", "/ann");
  await secondDevice("ann", "/phone", "/ann");
  const info = {
    id: share,
    kind: "share",
    name: "Groceries",
    role: "owner",
    head: 0,
  } as const;
  await assert.rejects(
    as("ann", () => service.setUpShare("/phone", info, { list: "secret" })),
    /not the shared list/,
  );
  await sync("ann", "/phone");
  assert.equal(cloud.servers.get(share)?.docs.has("secret"), false);
  await as("ann", () =>
    service.setUpShare("/phone", info, { list: "groceries" }),
  );
  assert.equal((await service.listShares("/phone")).length, 1);
});

test("a note cannot be shared from a shared folder or when it is not there, a second invitation goes to the same share, and a folder that holds a shared note cannot be shared", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.folderList.add("Plans");
  ann.folderList.add("Team");
  ann.note("a1", {}, "Plans");
  ann.note("a2", {}, "Team");
  ann.note("a3");
  await sync("ann", "/ann");
  await as("ann", () => service.shareFolder("/ann", "Team", "Team"));
  await as("ann", () => service.shareWith("/ann", NOTE, "ben@example.org"));
  for (const target of [
    { kind: "note", id: "a2", name: "x" }, // in a shared folder
    { kind: "note", id: "nope", name: "x" }, // not there
  ] as const)
    await assert.rejects(
      as("ann", () => service.shareWith("/ann", target, "cat@example.org")),
      messages.ShareError,
      target.id,
    );
  await assert.rejects(
    as("ann", () => service.shareFolder("/ann", "Plans", "Plans")),
    /A note in it is shared already/,
  );
  assert.equal(cloud.invitationsFor("cat").length, 0);
  // a note that is shared already takes another person into the same share
  await as("ann", () => service.shareWith("/ann", NOTE, "cat@example.org"));
  assert.equal(cloud.invitationsFor("cat").length, 1);
  assert.equal((await service.listShares("/ann")).length, 2);
});

test("a free account cannot share a note, and nothing is left on the device", async () => {
  const ann = await vaultOf("ann", "/ann");
  ann.note("a1");
  await sync("ann", "/ann");
  cloud.paid.delete("ann");
  await assert.rejects(
    as("ann", () => service.shareWith("/ann", NOTE, "ben@example.org")),
    ApiError,
  );
  assert.deepEqual(await service.listShares("/ann"), []);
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
    messages.ShareError,
  );
});

test("deleting the account lets go of every share of the vaults", async () => {
  await annAndBen();
  await as("ann", () => service.deleteAccount(["/ann"]));
  assert.deepEqual(await service.listShares("/ann"), []);
  assert.equal(h.user, "");
});

// ── Random: three accounts on four devices, one share, plans that lapse, members who are removed or leave ─────────────────────

/** The devices: whose each is, and what the share's folder is called on it. Ann owns the share and has it on two devices. */
const DEVICES = [
  { id: "ann", user: "ann", root: "Plans" },
  { id: "ann2", user: "ann", root: "Plans" },
  { id: "ben", user: "ben", root: "From Ann" },
  { id: "cat", user: "cat", root: "Team" },
] as const;
type Dev = (typeof DEVICES)[number];

/** Ids of the notes a server holds that are neither deleted nor in the trash. */
const liveIds = (server: FakeServer | undefined) =>
  [...(server?.docs.values() ?? [])]
    .filter(
      (d) =>
        d.kind === "note" &&
        !d.deleted &&
        parseNotePayload(d.payload)?.trashed !== true,
    )
    .map((d) => d.id)
    .sort();

async function randomRun(seed: number) {
  const rand = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  // a cloud and paths no earlier run used, so nothing the service keeps by scope or by path carries over
  h.user = "ann";
  h.ios.clear();
  cloud = new Cloud();
  cloud.n = seed * 1000;
  h.cloud = cloud;
  const path = (d: Dev) => `/${d.id}${seed}`;
  const [ann, ann2, ben, cat] = DEVICES;
  const io = {} as Record<Dev["id"], PartIo>;
  for (const d of DEVICES) {
    io[d.id] = new PartIo();
    if (d !== ann2) await vaultOf(d.user, path(d), io[d.id]);
  }
  addDirs(io.ann, "Plans");
  io.ann.note("a1", {}, "Plans");
  io.ann.note("a2", {}, "Plans");
  io.ann.note("a0");
  await sync("ann", path(ann));
  const share = await as("ann", () =>
    service.shareFolder(path(ann), "Plans", "Plans"),
  );
  await sync("ann", path(ann));
  for (const d of [ben, cat]) {
    cloud.invite(share, `${d.user}@example.org`, "ann");
    await as(d.user, () =>
      service.acceptInvitation(
        path(d),
        cloud.invitationsFor(d.user)[0],
        d.root,
      ),
    );
    await sync(d.user, path(d));
  }
  // Ann's second device downloads her vault, which brings the folder, and sets the share up in it by itself
  h.ios.set(path(ann2), io.ann2);
  service.expectDownload(path(ann2), personalOf(path(ann)));
  await sync("ann", path(ann2));
  assert.equal(
    await as("ann", () => service.autoSetUpShares(path(ann2))),
    1,
    `the share was not set up by itself (seed ${seed})`,
  );
  await sync("ann", path(ann2));

  const inside = (d: Dev) => [d.root, `${d.root}/Sub`];
  const outside = ["", "Mine"];
  const live = (d: Dev) =>
    [...io[d.id].files.keys()].filter(
      (f) => f.endsWith(".md") && !f.startsWith(".trash/"),
    );
  const idOf = (d: Dev, f: string) =>
    parseNoteFile(io[d.id].files.get(f)?.text ?? "").id;
  const created = new Set(["a0", "a1", "a2"]);
  const deleted = new Set<string>();
  const lapsed = new Set<string>();
  let n = 0;
  let events = 0;

  for (let step = 0; step < 70; step++) {
    const d = pick(DEVICES);
    const r = rand();
    const notes = live(d);
    const somewhere = () => pick(rand() < 0.5 ? inside(d) : outside);
    if (r < 0.26) {
      const id = `n${++n}`;
      const dir = somewhere();
      addDirs(io[d.id], dir);
      io[d.id].note(id, {}, dir);
      created.add(id);
    } else if (r < 0.38 && notes.length > 0) {
      edit(io[d.id], idOf(d, pick(notes)), `L${++n}`);
    } else if (r < 0.51 && notes.length > 0) {
      move(io[d.id], idOf(d, pick(notes)), somewhere());
    } else if (r < 0.56 && notes.length > 0) {
      const file = pick(notes);
      const item = parseNoteFile(io[d.id].files.get(file)?.text ?? "");
      io[d.id].files.delete(file);
      io[d.id].put(`.trash/${itemFileName(item)}`, serializeItem(item));
    } else if (r < 0.61 && notes.length > 0) {
      const file = pick(notes);
      // a note that got a new id is still the note whose text it has
      deleted.add(
        /body of ([an][0-9]+)/.exec(
          io[d.id].files.get(file)?.text ?? "",
        )?.[1] ?? idOf(d, file),
      );
      io[d.id].files.delete(file);
    } else if (r < 0.625 && events < 2) {
      events++;
      const who = pick([ben, cat]);
      const what = pick(["remove", "leave", "lapse", "lapse", "stop"] as const);
      try {
        if (what === "remove") cloud.remove(share, who.user);
        else if (what === "leave") {
          if ((await service.listShares(path(who))).length > 0)
            await as(who.user, () => service.leaveShare(path(who), share));
        } else if (what === "lapse") {
          const user = pick(["ann", "ben", "cat"]);
          if (lapsed.delete(user)) cloud.paid.add(user);
          else {
            lapsed.add(user);
            cloud.paid.delete(user);
          }
        } else if ((await service.listShares(path(ann))).length > 0)
          await as("ann", () => service.stopSharing(path(ann), share));
      } catch (err) {
        // what the server refuses (a plan that lapsed, someone who is not in the share) is its rule, not a failure
        if (!(err instanceof ApiError)) throw err;
      }
    } else await sync(d.user, path(d));
  }

  // everyone pays again, and the devices sync until a whole round changes nothing
  for (const user of ["ann", "ben", "cat"]) cloud.paid.add(user);
  for (let round = 0; ; round++) {
    assert.ok(round < 12, `the devices never settled (seed ${seed})`);
    let moved = 0;
    for (const d of DEVICES) {
      const report = await sync(d.user, path(d));
      assert.ok(
        report,
        `${d.id}'s sync failed: ${status.getStatus(path(d)).message} (seed ${seed})`,
      );
      moved += report.pulled + report.pushed + report.merged + report.copies;
    }
    if (moved === 0) break;
  }

  const why = `(seed ${seed})`;
  for (const d of DEVICES) {
    const at = (await service.listShares(path(d)))[0]?.at;
    const inShare = (f: string) => !!at && (f === at || f.startsWith(`${at}/`));
    const ids = live(d).map((f) => idOf(d, f));
    assert.equal(
      new Set(ids).size,
      ids.length,
      `${d.id} has a note twice ${why}`,
    );
    // a scope and the disk's part of it hold the same notes: the person's own scope all of the disk outside their share, and the share
    // all of the share's folder
    const own = liveIds(cloud.servers.get(personalOf(path(d))));
    assert.deepEqual(
      live(d)
        .filter((f) => !inShare(f))
        .map((f) => idOf(d, f))
        .sort(),
      own,
      `${d.id}'s own scope differs from their disk ${why}`,
    );
    if (at) {
      const shared = liveIds(cloud.servers.get(share));
      assert.deepEqual(
        live(d)
          .filter(inShare)
          .map((f) => idOf(d, f))
          .sort(),
        shared,
        `${d.id}'s share differs from their disk ${why}`,
      );
      // no note is live in two scopes of one person
      for (const id of shared)
        assert.ok(
          !own.includes(id),
          `${id} is in two scopes of ${d.id} ${why}`,
        );
    }
  }
  // nothing that nobody deleted is lost: its text is on some device, live or in the trash
  for (const id of created)
    if (!deleted.has(id))
      assert.ok(
        DEVICES.some((d) =>
          [...io[d.id].files.values()].some((f) =>
            f.text.includes(`body of ${id}`),
          ),
        ),
        `${id} was lost ${why}`,
      );
}

test("random edits, moves, trash and deletes on four devices of three accounts, with plans that lapse and members who are removed or leave, end with each disk equal to its scopes and no note lost", async () => {
  // SERVICE_SEED=7 runs one seed; SERVICE_SEEDS=2000 the 2,000 runs
  const only = Number(process.env.SERVICE_SEED);
  const count = Number(process.env.SERVICE_SEEDS) || 40;
  for (let seed = only || 1; seed <= (only || count); seed++)
    try {
      await randomRun(seed);
    } catch (err) {
      throw new Error(`seed ${seed}: ${(err as Error).message}`);
    }
}, 3_600_000);

// ── Random: one note shared by an account with two devices and two members ─────────────────────────────────────────────────

async function randomNoteRun(seed: number) {
  const rand = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  h.user = "ann";
  h.ios.clear();
  service.resetAutoShares();
  cloud = new Cloud();
  cloud.n = seed * 1000 + 500_000;
  h.cloud = cloud;
  const path = (d: Dev) => `/${d.id}n${seed}`;
  const [ann, ann2, ben, cat] = DEVICES;
  const io = {} as Record<Dev["id"], PartIo>;
  for (const d of DEVICES) {
    io[d.id] = new PartIo();
    if (d !== ann2) await vaultOf(d.user, path(d), io[d.id]);
  }
  addDirs(io.ann, "Plans");
  io.ann.note("a1", {}, "Plans");
  io.ann.note("a2", {}, "Plans");
  io.ann.note("a0");
  await sync("ann", path(ann));
  const { scope: share } = await as("ann", () =>
    service.shareWith(path(ann), NOTE, "ben@example.org"),
  );
  cloud.invite(share, "cat@example.org", "ann");
  await sync("ann", path(ann));
  for (const d of [ben, cat]) {
    await as(d.user, () =>
      service.acceptInvitation(
        path(d),
        cloud.invitationsFor(d.user)[0],
        d.root,
      ),
    );
    await sync(d.user, path(d));
  }
  h.ios.set(path(ann2), io.ann2);
  service.expectDownload(path(ann2), personalOf(path(ann)));
  await sync("ann", path(ann2));
  assert.equal(
    await as("ann", () => service.autoSetUpShares(path(ann2))),
    1,
    `the note share was not set up by itself (seed ${seed})`,
  );
  await sync("ann", path(ann2));

  const outside = (d: Dev) => ["", "Mine", d.root];
  const live = (d: Dev) =>
    [...io[d.id].files.keys()].filter(
      (f) => f.endsWith(".md") && !f.startsWith(".trash/"),
    );
  const idOf = (d: Dev, f: string) =>
    parseNoteFile(io[d.id].files.get(f)?.text ?? "").id;
  const created = new Set(["a0", "a1", "a2"]);
  const deleted = new Set<string>();
  const lapsed = new Set<string>();
  let n = 0;
  let events = 0;

  for (let step = 0; step < 70; step++) {
    const d = pick(DEVICES);
    const r = rand();
    const notes = live(d);
    if (r < 0.24) {
      const id = `n${++n}`;
      const dir = pick(outside(d));
      addDirs(io[d.id], dir);
      io[d.id].note(id, {}, dir);
      created.add(id);
    } else if (r < 0.4 && notes.length > 0) {
      edit(io[d.id], idOf(d, pick(notes)), `L${++n}`);
    } else if (r < 0.52 && notes.length > 0) {
      move(io[d.id], idOf(d, pick(notes)), pick(outside(d)));
    } else if (r < 0.58 && notes.length > 0) {
      const file = pick(notes);
      const item = parseNoteFile(io[d.id].files.get(file)?.text ?? "");
      io[d.id].files.delete(file);
      io[d.id].put(`.trash/${itemFileName(item)}`, serializeItem(item));
    } else if (r < 0.63 && notes.length > 0) {
      // not the shared note: deleting that one ends the share for everyone, which is its own test
      const file = pick(notes);
      const text = io[d.id].files.get(file)?.text ?? "";
      if (!/body of a1\b/.test(text)) {
        deleted.add(/body of ([an][0-9]+)/.exec(text)?.[1] ?? idOf(d, file));
        io[d.id].files.delete(file);
      }
    } else if (r < 0.655 && events < 2) {
      events++;
      const who = pick([ben, cat]);
      const what = pick(["remove", "leave", "lapse", "lapse", "stop"] as const);
      try {
        if (what === "remove") cloud.remove(share, who.user);
        else if (what === "leave") {
          if ((await service.listShares(path(who))).length > 0)
            await as(who.user, () => service.leaveShare(path(who), share));
        } else if (what === "lapse") {
          const user = pick(["ann", "ben", "cat"]);
          if (lapsed.delete(user)) cloud.paid.add(user);
          else {
            lapsed.add(user);
            cloud.paid.delete(user);
          }
        } else if ((await service.listShares(path(ann))).length > 0)
          await as("ann", () => service.stopSharing(path(ann), share));
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
      }
    } else await sync(d.user, path(d));
  }

  for (const user of ["ann", "ben", "cat"]) cloud.paid.add(user);
  for (let round = 0; ; round++) {
    assert.ok(round < 12, `the devices never settled (seed ${seed})`);
    let moved = 0;
    for (const d of DEVICES) {
      const report = await sync(d.user, path(d));
      assert.ok(
        report,
        `${d.id}'s sync failed: ${status.getStatus(path(d)).message} (seed ${seed})`,
      );
      moved += report.pulled + report.pushed + report.merged + report.copies;
    }
    if (moved === 0) break;
  }

  const why = `(seed ${seed})`;
  for (const d of DEVICES) {
    const has = (await service.listShares(path(d))).length > 0;
    const ids = live(d).map((f) => idOf(d, f));
    assert.equal(
      new Set(ids).size,
      ids.length,
      `${d.id} has a note twice ${why}`,
    );
    // the person's own scope holds every note of the disk but the shared one, and the share holds that one
    const own = liveIds(cloud.servers.get(personalOf(path(d))));
    assert.deepEqual(
      ids.filter((id) => !(has && id === "a1")).sort(),
      own,
      `${d.id}'s own scope differs from their disk ${why}`,
    );
    if (has) {
      assert.deepEqual(
        ids.filter((id) => id === "a1"),
        liveIds(cloud.servers.get(share)),
        `${d.id}'s share differs from their disk ${why}`,
      );
      assert.ok(!own.includes("a1"), `a1 is in two scopes of ${d.id} ${why}`);
    }
  }
  for (const id of created)
    if (!deleted.has(id))
      assert.ok(
        DEVICES.some((d) =>
          [...io[d.id].files.values()].some((f) =>
            f.text.includes(`body of ${id}`),
          ),
        ),
        `${id} was lost ${why}`,
      );
}

test("random edits, moves, trash and deletes on four devices of three accounts that share one note, with plans that lapse and members who are removed or leave, end with each disk equal to its scopes and no note lost", async () => {
  // SERVICE_SEED=7 runs one seed; SERVICE_SEEDS=2000 the 2,000 runs
  const only = Number(process.env.SERVICE_SEED);
  const count = Number(process.env.SERVICE_SEEDS) || 40;
  for (let seed = only || 1; seed <= (only || count); seed++)
    try {
      await randomNoteRun(seed);
    } catch (err) {
      throw new Error(`seed ${seed}: ${(err as Error).message}`);
    }
}, 3_600_000);

test("a note moved out of a shared folder is deleted in the share for the others and stays the mover's own; one moved in is shared and leaves their own", async () => {
  const { ann, ben, share } = await annAndBen();
  const personal = personalOf("/ann");
  const doc = (id: string, scope: string) =>
    cloud.servers.get(scope)?.docs.get(id);
  const moveOnDisk = (id: string, to: string) => {
    const [from] = [...ann.files.keys()].filter((p) => p.endsWith(`-${id}.md`));
    ann.files.delete(from);
    ann.note(id, {}, to);
  };

  // out: the share's Deleted list holds it, Ben no longer has it, Ann's own scope has it
  moveOnDisk("a1", "");
  await sync("ann", "/ann");
  await sync("ben", "/ben");
  await sync("ann", "/ann");
  assert.ok(doc("a1", share)?.deleted);
  assert.ok(!doc("a1", personal)?.deleted);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a2"]);
  assert.ok(
    [...ann.files.keys()].some((p) => !p.includes("/") && p.endsWith("-a1.md")),
  );

  // in: Ben gets it, and it is no longer in Ann's own scope
  moveOnDisk("a0", "Plans");
  await sync("ann", "/ann");
  await sync("ben", "/ben");
  assert.ok(!doc("a0", share)?.deleted);
  assert.ok(doc("a0", personal)?.deleted);
  assert.deepEqual(filesIn(ben, "From Ann"), ["a0", "a2"]);
});

test("a share is set up in a new place by its name: a new folder for a folder, a list for a list", async () => {
  const { share } = await annAndBen();
  await vaultOf("ann", "/work");
  const info = (id: string, name: string) =>
    ({ id, kind: "share", name, role: "owner", head: 0 }) as const;
  await as("ann", () =>
    service.setUpShare("/work", info(share, "Plans"), { name: "Our plans" }),
  );
  await sync("ann", "/work");
  assert.equal((await service.listShares("/work"))[0].at, "Our plans");
  assert.ok(filesIn(h.ios.get("/work") as FakeIo, "Our plans").length > 0);

  const ann = h.ios.get("/ann") as FakeIo;
  await changeIndex(ann.tasks, "/ann", (i) =>
    addList(i, { id: "groceries", name: "Groceries" }),
  );
  await sync("ann", "/ann");
  const list = await as("ann", () =>
    service.shareList("/ann", "groceries", "Groceries"),
  );
  await sync("ann", "/ann");
  await as("ann", () =>
    service.setUpShare("/work", info(list, "Groceries"), { name: "Shopping" }),
  );
  const work = h.ios.get("/work") as FakeIo;
  assert.deepEqual(
    (await readIndex(work.tasks, "/work")).lists
      .filter((l) => l.id === "groceries")
      .map((l) => l.name),
    ["Shopping"],
  );
});
