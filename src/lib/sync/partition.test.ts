// The real engine and the real vault store, one run per scope, over one in-memory disk per device and one fake
// server per scope (the person's own, and the share). What is tested is partition.ts: which scope a note, a folder, a task list and a
// folder's order belong to, what a share can and cannot touch on the disk, and that moving a note in or out loses nothing.
import assert from "node:assert/strict";
import { test } from "vitest";
import { parseNoteFile, serializeItem } from "../fileFormat";
import {
  addList,
  makeTask,
  parseIndex,
  parseTasks,
  serializeIndex,
  serializeTasks,
} from "../tasks/taskStore";
import { mulberry32 } from "../testRng";
import { itemFileName } from "../vault/itemPaths";
import { syncVault } from "./engine";
import {
  checkMount,
  checkNoteMount,
  type FolderMount,
  fromShare,
  isFolderMount,
  isListMount,
  isNoteMount,
  type ListMount,
  type Mount,
  MountMissing,
  mountOf,
  moveMounts,
  personalIo,
  seedListState,
  shareFolderIo,
  shareListIo,
  shareNoteIo,
  toShare,
  within,
} from "./partition";
import { noteJson, parseFolders, parseNotePayload } from "./payload";
import {
  addDirs,
  edit,
  type FakeIo,
  move,
  PartIo,
  pathOf,
} from "./testing/fakeIo";
import { FakeServer } from "./testing/fakeServer";
import type { Remote, SyncState } from "./types";
import { createVaultStore, VaultLooksWiped } from "./vaultStore";

const V = "/v";
const T0 = "2026-01-01T00:00:00.000Z";

// Ids for conflict copies and for notes that become new notes: one counter for every device, as real ids are unique everywhere
let fresh = 0;
const newId = () => `z${++fresh}`;

/** A remote that says what it is sent, when PARTITION_WATCH is set. */
function spy(remote: Remote, who: string, disk: () => string): Remote {
  if (!process.env.PARTITION_WATCH) return remote;
  return {
    ...remote,
    push: async (changes) => {
      console.log(
        `PUSH ${who}: ${changes
          .filter((c) => c.kind === "note")
          .map((c) => `${c.id}${c.deleted ? " DELETE" : ""} base ${c.base_rev}`)
          .join(", ")} | disk: ${disk()}`,
      );
      return remote.push(changes);
    },
  };
}

/** One device of one person: a disk, the state of its personal run, and (when it has mounted a share) the state of the share's run. */
function device(personal: FakeServer, share?: FakeServer, label = "") {
  const io = new PartIo();
  const state: SyncState = { scope: "p", cursor: 0, docs: {} };
  const shareState: SyncState = { scope: "s", cursor: 0, docs: {} };
  let shareFile: string | null = null;
  const d = {
    io,
    state,
    shareState,
    mount: null as Mount | null,
    personal: () =>
      syncVault(
        {
          remote: spy(personal.remote(), `${label} personal`, () =>
            [...io.files]
              .filter(([, f]) =>
                f.text.includes(`body of ${process.env.PARTITION_WATCH}`),
              )
              .map(([p]) => p)
              .join("+"),
          ),
          local: createVaultStore(
            V,
            personalIo(io, V, () => (d.mount ? [d.mount] : []), {
              newId,
              onMoved: (from, to) => {
                if (d.mount) d.mount = moveMounts([d.mount], from, to)[0];
              },
            }),
            state,
          ),
          newId,
        },
        state,
      ),
    share: () => {
      const m = d.mount;
      if (!m || !share) throw new Error("this device has no share");
      const file = {
        readState: async () => shareFile,
        writeState: async (t: string) => {
          shareFile = t;
        },
      };
      if (isListMount(m)) seedListState(shareState, m.list);
      const view = isFolderMount(m)
        ? shareFolderIo(io, () => (d.mount as FolderMount).root, file, newId)
        : isNoteMount(m)
          ? shareNoteIo(io, m.note, () => m.place ?? null, file)
          : shareListIo(io, V, (m as ListMount).list, file);
      return syncVault(
        {
          remote: spy(share.remote(), `${label} share`, () => ""),
          local: createVaultStore(V, view, shareState),
          newId,
        },
        shareState,
      );
    },
    /** The personal run, then the share's: what the app will do. Gives how many docs moved. */
    async sync() {
      const p = await d.personal();
      const s = d.mount ? await d.share() : null;
      return p.pushed + p.pulled + (s ? s.pushed + s.pulled : 0);
    },
  };
  return d;
}

type Device = ReturnType<typeof device>;

/** Syncs every device in turn until a whole round changes nothing. */
async function settle(devs: Device[], after: (d: Device) => void = () => {}) {
  for (let round = 0; round < 12; round++) {
    let moved = 0;
    for (const d of devs) {
      moved += await d.sync();
      after(d);
    }
    if (moved === 0) return;
  }
  throw new Error("the devices never settled");
}

const file = (id: string, dir = "", title = `Note ${id}`) =>
  `${dir ? `${dir}/` : ""}${itemFileName({ id, title } as never)}`;

const putNote = (io: FakeIo, id: string, dir = "", over = {}) => {
  addDirs(io, dir);
  return io.note(id, over, dir);
};

const liveNotes = (s: FakeServer) =>
  [...s.docs.values()]
    .filter((x) => x.kind === "note" && !x.deleted)
    .map((x) => x.id)
    .sort();

const folderNames = (s: FakeServer) =>
  parseFolders(s.docs.get("folders")?.payload ?? '{"folders":[]}')
    .map((f) => f.name)
    .sort();

const notePayload = (s: FakeServer, id: string) =>
  parseNotePayload(s.docs.get(id)?.payload ?? "");

const files = (io: FakeIo) => [...io.files.keys()].sort();

// ── The rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("the rules: which mount holds a folder, paths inside and outside it, and what cannot be shared", () => {
  const mounts: Mount[] = [
    { scope: "s1", root: "Work/Plans" },
    { scope: "s2", list: "groceries" },
  ];
  assert.equal(mountOf("Work/Plans", mounts)?.scope, "s1");
  assert.equal(mountOf("Work/Plans/2026/Q1", mounts)?.scope, "s1");
  assert.equal(mountOf("Work", mounts), null);
  assert.equal(
    mountOf("Work/PlansB", mounts),
    null,
    "a name that only starts the same is another folder",
  );
  assert.equal(mountOf(null, mounts), null);
  assert.ok(
    within("Work", "Work/Plans") &&
      within("Work", "Work") &&
      !within("Work", "Workshop") &&
      !within("Work", null),
  );

  assert.equal(
    toShare("Work/Plans", "Work/Plans"),
    null,
    "the root is the share's top",
  );
  assert.equal(toShare("Work/Plans", "Work/Plans/2026/Q1"), "2026/Q1");
  assert.equal(fromShare("Team", null), "Team");
  assert.equal(fromShare("Team", "2026/Q1"), "Team/2026/Q1");
  for (const bad of ["../x", "a/../b", ".graphene", "/abs", "a//b", ""])
    assert.equal(
      fromShare("Team", bad),
      "Team",
      `${JSON.stringify(bad)} is not a folder of a share`,
    );

  const folders = ["Work", "Work/Plans", "Work/Plans/2026", "Other"];
  assert.equal(checkMount("Other", mounts, folders), null);
  assert.equal(
    checkMount("Work", mounts, folders),
    "A folder in it is shared already.",
  );
  assert.equal(
    checkMount("Work/Plans", mounts, folders),
    "That folder is in a share already.",
  );
  assert.equal(
    checkMount("work/plans/2026", mounts, folders),
    "That folder is not in the vault.",
    "not a folder that exists",
  );
  assert.equal(
    checkMount("Work/Plans/2026", mounts, folders),
    "That folder is in a share already.",
  );
  assert.equal(
    checkMount(".graphene", mounts, [".graphene"]),
    "That is not a folder of the vault.",
  );
  assert.equal(
    checkMount("", mounts, folders),
    "That is not a folder of the vault.",
  );

  const moved = moveMounts(mounts, "Work", "Projects");
  assert.deepEqual(moved[0], { scope: "s1", root: "Projects/Plans" });
  assert.deepEqual(moved[1], mounts[1]);
  assert.deepEqual(
    moveMounts(mounts, "Work/Plan", "X")[0],
    mounts[0],
    "only a folder that holds the root moves it",
  );
});

// ── Notes and folders ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("a note is in the scope of the folder it is in, and in no other; the share's folders are relative to its root", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "n1", "Plans");
  putNote(a.io, "n2", "Plans/2026");
  putNote(a.io, "n3");
  putNote(a.io, "n4", "Other");
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();

  assert.deepEqual(liveNotes(pa), ["n3", "n4"]);
  assert.deepEqual(liveNotes(sh), ["n1", "n2"]);
  assert.deepEqual(
    folderNames(pa),
    ["Other", "Plans"],
    "the shared folder stays in the person's list, what is under it does not",
  );
  assert.deepEqual(folderNames(sh), ["2026"]);
  const [f2026] = parseFolders(sh.docs.get("folders")?.payload ?? "");
  assert.equal(f2026.parent, null);
  assert.equal(
    notePayload(sh, "n1")?.folderId,
    null,
    "a note at the top of the share has no folder",
  );
  assert.equal(notePayload(sh, "n2")?.folderId, f2026.id);
  assert.equal(notePayload(pa, "n4") !== null, true);

  // a second run changes nothing in either
  const seqs = [pa.seq, sh.seq];
  assert.equal(await a.sync(), 0);
  assert.deepEqual([pa.seq, sh.seq], seqs);
});

test("a member mounts the share under a name of their own and edits flow both ways", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "n1", "Plans");
  putNote(a.io, "n2", "Plans/2026");
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();

  const b = device(pb, sh);
  b.io.folderList.add("Team");
  b.mount = { scope: "s", root: "Team" };
  await b.sync();
  assert.deepEqual(
    files(b.io),
    [file("n1", "Team"), file("n2", "Team/2026")].sort(),
  );
  assert.ok(b.io.folderList.has("Team/2026"));
  assert.deepEqual(
    liveNotes(pb),
    [],
    "nothing of the share is in the member's own scope",
  );

  edit(b.io, "n2", "from ben");
  await b.sync();
  await a.sync();
  const text = a.io.files.get(file("n2", "Plans/2026"))?.text ?? "";
  assert.match(text, /from ben/);
  assert.match(
    text,
    /folderId: Plans\/2026/,
    "on the owner's disk the note says where it is on the owner's disk",
  );
  assert.equal(await a.sync(), 0);
});

test("moving a note into a shared folder leaves the personal scope and joins the share, and back out again", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const b = device(pb, sh);
  b.io.folderList.add("Team");
  putNote(a.io, "keep", "Plans");
  putNote(a.io, "x", "Other", { body: "line 1" });
  a.mount = { scope: "s", root: "Plans" };
  b.mount = { scope: "s", root: "Team" };
  await settle([a, b]);
  assert.deepEqual(liveNotes(pa), ["x"]);

  move(a.io, "x", "Plans");
  await a.sync();
  assert.deepEqual(liveNotes(pa), [], "left the personal scope");
  assert.equal(
    pa.docs.get("x")?.deleted,
    true,
    "as a delete, which the person's other devices apply",
  );
  assert.deepEqual(liveNotes(sh), ["keep", "x"], "joined the share");
  await b.sync();
  assert.ok(pathOf(b.io, "x")?.startsWith("Team/"));

  move(a.io, "x", "Other");
  await a.sync();
  assert.deepEqual(
    liveNotes(pa),
    ["x"],
    "back in the personal scope, on top of its own tombstone",
  );
  assert.deepEqual(
    liveNotes(sh),
    ["keep"],
    "gone from the share, for everyone in it",
  );
  await b.sync();
  assert.equal(pathOf(b.io, "x"), undefined);
  assert.equal(
    parseNoteFile(a.io.files.get(file("x", "Other"))?.text ?? "").body,
    "line 1",
  );
});

test("a note trashed in a shared folder stays in the share, and a personal note's trash stays personal", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "in", "Plans");
  putNote(a.io, "out", "Other");
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();

  // the app's trash: the file goes to .trash with the folder it will go back to written in it
  for (const [id, dir] of [
    ["in", "Plans"],
    ["out", "Other"],
  ] as const) {
    const path = pathOf(a.io, id) as string;
    const item = parseNoteFile(a.io.files.get(path)?.text ?? "");
    a.io.files.delete(path);
    a.io.put(
      `.trash/${itemFileName(item)}`,
      serializeItem({ ...item, folderId: dir }),
    );
  }
  await a.sync();
  assert.equal(notePayload(sh, "in")?.trashed, true);
  assert.equal(
    notePayload(sh, "in")?.folderId,
    null,
    "in the share it will go back to the share's top",
  );
  assert.equal(notePayload(pa, "out")?.trashed, true);
  assert.equal(
    pa.docs.get("in")?.deleted ?? true,
    true,
    "the personal scope has not got the shared one",
  );
  assert.equal(await a.sync(), 0);
});

// ── What each view may do to the disk ───────────────────────────────────────────────────────────────────────────────────────

test("a personal note whose doc says it is in the shared folder is put at the top of the vault, never into the share", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "n1", "Plans");
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();
  const plans = parseFolders(pa.docs.get("folders")?.payload ?? "").find(
    (f) => f.name === "Plans",
  );
  assert.ok(plans);

  // a stale device sent a personal note into the folder before it was shared
  await pa.remote().push([
    {
      id: "n9",
      kind: "note",
      base_rev: 0,
      payload: noteJson({
        title: "Mine",
        folderId: plans.id,
        body: "personal",
        createdAt: T0,
        updatedAt: T0,
      }),
      deleted: false,
    },
  ]);
  await a.sync();
  assert.ok(files(a.io).includes(file("n9", "", "Mine")), "at the top");
  assert.ok(
    !files(a.io).some((p) => p.startsWith("Plans/") && p.includes("n9")),
  );
  assert.deepEqual(liveNotes(sh), ["n1"], "the share never saw it");
  assert.equal(
    notePayload(pa, "n9")?.folderId,
    null,
    "and the person's scope says where it really is",
  );
});

test("the order of folders, which is one file a save replaces whole, keeps the ranks of what the other view cannot see", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const a2 = device(pa);
  const b = device(pb, sh);
  b.io.folderList.add("Team");
  putNote(a.io, "n1", "Plans/2026");
  addDirs(a.io, "Other");
  a.io.ranks = [
    { id: "Other", order: 1 },
    { id: "Plans/2026", order: 5 },
  ];
  a.mount = { scope: "s", root: "Plans" };
  b.mount = { scope: "s", root: "Team" };
  await settle([a, a2, b]);
  const rank = (io: FakeIo, id: string) =>
    (io.ranks as { id: string; order?: number }[]).find((r) => r.id === id)
      ?.order;
  assert.equal(rank(b.io, "Team/2026"), 5);
  assert.equal(rank(a2.io, "Other"), 1);

  // the person ranks their own folders on the other device: it reaches the shared-folder device without losing the share's rank
  a2.io.ranks = [{ id: "Other", order: 2 }];
  await settle([a2, a, b]);
  assert.equal(rank(a.io, "Other"), 2);
  assert.equal(
    rank(a.io, "Plans/2026"),
    5,
    "the personal save wrote the share's rank back",
  );

  // and a member ranks a folder of the share: it reaches the owner without losing the owner's other ranks
  b.io.ranks = [{ id: "Team/2026", order: 7 }];
  await settle([b, a, a2]);
  assert.equal(rank(a.io, "Plans/2026"), 7);
  assert.equal(
    rank(a.io, "Other"),
    2,
    "the share's save wrote the personal rank back",
  );
});

test("a folder that goes from the person's list never takes a shared folder, or one that holds it, with it", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const a2 = device(pa);
  putNote(a.io, "n1", "Work/Plans");
  a.mount = { scope: "s", root: "Work/Plans" };
  await settle([a, a2]);
  assert.ok(
    a2.io.folderList.has("Work/Plans"),
    "the shared folder is an empty folder on the person's other device",
  );

  // the other device deletes "Work" (it looks empty there)
  a2.io.folderList.delete("Work/Plans");
  a2.io.folderList.delete("Work");
  await a2.sync();
  await a.personal();
  assert.ok(
    files(a.io).includes(file("n1", "Work/Plans")),
    "the notes are where they were",
  );
  assert.ok(
    !a.io.removedFolders.includes("Work") &&
      !a.io.removedFolders.includes("Work/Plans"),
  );
  await a.share();
  assert.deepEqual(liveNotes(sh), ["n1"]);
});

test("a personal folder that another device moves into the shared folder's name is not moved into the share here", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const a2 = device(pa);
  putNote(a.io, "keep", "Plans");
  putNote(a.io, "p1", "Other");
  putNote(a.io, "p2", "Other/Deep");
  a.mount = { scope: "s", root: "Plans" };
  await settle([a, a2]);

  // on the other device "Plans" is an ordinary folder: the person drags their private folder into it
  await a2.io.renameFolder("Other", "Plans/Other");
  await settle([a2, a]);
  assert.ok(
    files(a.io).includes(file("p1", "Other")),
    "the private notes stayed where they were",
  );
  assert.ok(files(a.io).includes(file("p2", "Other/Deep")));
  assert.deepEqual(liveNotes(sh), ["keep"], "and none of them is in the share");
});

test("a shared folder that is renamed in the app goes on syncing and sends nothing; one renamed outside the app stops with an error and deletes nothing", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const b = device(pb, sh);
  b.io.folderList.add("Team");
  putNote(a.io, "n1", "Plans");
  putNote(a.io, "n2", "Plans/2026");
  putNote(a.io, "n3");
  a.mount = { scope: "s", root: "Plans" };
  b.mount = { scope: "s", root: "Team" };
  await settle([a, b]);
  const seqs = [pa.docs.get("n3")?.rev, sh.seq];

  // the app renames the directory and tells its mount
  await a.io.renameFolder("Plans", "Group");
  a.mount = moveMounts([a.mount as Mount], "Plans", "Group")[0];
  await a.sync();
  assert.deepEqual(
    [pa.docs.get("n3")?.rev, sh.seq],
    seqs,
    "no note and no share doc was touched",
  );
  assert.ok(files(a.io).includes(file("n2", "Group/2026")));
  edit(a.io, "n1", "after the rename");
  await a.sync();
  await b.sync();
  assert.match(
    b.io.files.get(file("n1", "Team"))?.text ?? "",
    /after the rename/,
  );

  // another program renames it: the share's run cannot find its folder and must not read that as everything deleted
  await a.io.renameFolder("Group", "Elsewhere");
  const before = sh.seq;
  await assert.rejects(a.share(), MountMissing);
  assert.equal(sh.seq, before);
  assert.deepEqual(liveNotes(sh), ["n1", "n2"]);
  await a.personal(); // the person's own scope is fine
  assert.deepEqual(liveNotes(sh), ["n1", "n2"]);
});

test("a member's docs cannot reach outside the shared folder: no path out of it, no task file, no task index", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "n1", "Plans");
  a.mount = { scope: "s", root: "Plans" };
  const index = serializeIndex(
    addList(parseIndex(null), { id: "mine", name: "Mine" } as never),
  );
  a.io.taskFiles.set(`${V}/.tasks/index.json`, index);
  await a.sync();
  const tasks = new Map(a.io.taskFiles);
  const outside = new Set(files(a.io).filter((p) => !p.startsWith("Plans/")));

  const note = (id: string, folderId: string | null, title = `evil ${id}`) => ({
    id,
    kind: "note" as const,
    base_rev: 0,
    payload: noteJson({
      title,
      folderId,
      body: "x",
      createdAt: T0,
      updatedAt: T0,
    }),
    deleted: false,
  });
  await sh.remote().push([
    note("h1", "../../escape"),
    note("h2", ".graphene"),
    note("h3", "a/../../b"),
    note("h4", "C:/Windows"),
    note("h5", ".trash"),
    {
      id: "tasks",
      kind: "tasklist",
      base_rev: 0,
      payload: serializeTasks([makeTask({ id: "t", title: "x", now: T0 })]),
      deleted: false,
    },
    {
      id: "index",
      kind: "taskindex",
      base_rev: 0,
      payload: serializeIndex(parseIndex(null)),
      deleted: false,
    },
    {
      id: "mine",
      kind: "tasklist",
      base_rev: 0,
      payload: serializeTasks([]),
      deleted: false,
    },
  ]);
  await a.share();

  assert.deepEqual(
    new Set(files(a.io).filter((p) => !p.startsWith("Plans/"))),
    outside,
    "nothing outside the folder",
  );
  for (const p of files(a.io)) assert.ok(!p.includes(".."), p);
  for (const id of ["h1", "h2", "h3", "h4", "h5"])
    assert.ok(
      pathOf(a.io, id)?.startsWith("Plans/"),
      `${id} is inside the share`,
    );
  assert.deepEqual(
    a.io.taskFiles,
    tasks,
    "the person's task files are as they were",
  );
  assert.equal(a.io.taskFiles.get(`${V}/.tasks/index.json`), index);
});

// ── One id, two scopes ─────────────────────────────────────────────────────────────────────────────────────────────────────

const noteDoc = (
  id: string,
  title: string,
  body: string,
  folderId: string | null = null,
) => ({
  id,
  kind: "note" as const,
  base_rev: 0,
  payload: noteJson({ title, folderId, body, createdAt: T0, updatedAt: T0 }),
  deleted: false,
});

const itemsOnDisk = (io: FakeIo) =>
  [...io.files.values()].map((f) => parseNoteFile(f.text));

test("an id that the share brings and the person's scope has: the person's note becomes a new note, the share's keeps the id", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "keep", "Plans");
  putNote(a.io, "x", "Other", { body: "mine" });
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();
  assert.deepEqual(liveNotes(pa), ["x"]);

  // another member puts a note with the same id into the share (they took it out of a share and back in, say)
  await sh.remote().push([noteDoc("x", "Theirs", "shared")]);
  await a.sync(); // the share run comes after the personal run: the move to a new id goes up in the next one
  await a.sync();
  const ids = itemsOnDisk(a.io).map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "no id is twice on the disk");
  assert.ok(
    files(a.io).includes(file("x", "Plans", "Theirs")),
    "the share's note has the id, in the share's folder",
  );
  const mine = itemsOnDisk(a.io).find((i) => i.body === "mine");
  assert.ok(mine && mine.id !== "x", "the person's note has a new id");
  assert.deepEqual(
    liveNotes(sh),
    ["keep", "x"],
    "the share is as its members have it",
  );
  assert.deepEqual(
    liveNotes(pa),
    [mine.id],
    "the person's scope lost the old id and has the new one",
  );
  assert.equal(await a.sync(), 0);
});

test("an id that the person's scope brings and a shared folder has here: the incoming note becomes a new note, the share's stays", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  putNote(a.io, "x", "Plans", { body: "shared" });
  a.mount = { scope: "s", root: "Plans" };
  await a.sync();
  assert.deepEqual(liveNotes(sh), ["x"]);

  // the person's other device sends a note with that id to their own scope
  await pa.remote().push([noteDoc("x", "Mine", "mine")]);
  await a.sync();
  const ids = itemsOnDisk(a.io).map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "no id is twice on the disk");
  assert.equal(
    parseNoteFile(a.io.files.get(file("x", "Plans"))?.text ?? "").body,
    "shared",
    "the shared note is untouched",
  );
  const mine = itemsOnDisk(a.io).find((i) => i.body === "mine");
  assert.ok(mine && mine.id !== "x");
  assert.deepEqual(liveNotes(sh), ["x"], "and the share has nothing new");
  assert.deepEqual(liveNotes(pa), [mine.id]);
  assert.equal(
    pa.docs.get("x")?.deleted,
    true,
    "the person's scope says the old id is gone",
  );
  assert.equal(await a.sync(), 0);
});

// ── Task lists ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("a shared task list leaves the personal scope but keeps its place in the index, and the member gets that file only", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  const b = device(pb, sh);
  const list = `${V}/.tasks/groceries.json`;
  const index = serializeIndex(
    addList(parseIndex(null), { id: "groceries", name: "Groceries" } as never),
  );
  a.io.taskFiles.set(`${V}/.tasks/index.json`, index);
  a.io.taskFiles.set(
    list,
    serializeTasks([makeTask({ id: "t1", title: "Milk", now: T0 })]),
  );
  await a.personal();
  assert.equal(pa.docs.get("groceries")?.deleted, false);

  a.mount = { scope: "s", list: "groceries" };
  b.mount = { scope: "s", list: "groceries" };
  await a.sync();
  assert.equal(
    pa.docs.get("groceries")?.deleted,
    true,
    "gone from the person's scope",
  );
  assert.equal(pa.docs.get("index")?.deleted, false, "the index entry stays");
  assert.deepEqual(
    [...sh.docs.keys()],
    ["groceries"],
    "the share has the list and nothing else",
  );
  assert.equal(sh.docs.get("groceries")?.kind, "tasklist");

  await b.sync();
  assert.deepEqual(
    [...b.io.taskFiles.keys()],
    [list],
    "the member's disk has that one file",
  );
  assert.equal(
    parseTasks(JSON.parse(b.io.taskFiles.get(list) ?? "[]"))[0]?.title,
    "Milk",
  );

  // a change on either side reaches the other through the share, and the personal scope does not see it
  b.io.taskFiles.set(
    list,
    serializeTasks([
      makeTask({ id: "t1", title: "Milk", now: T0 }),
      makeTask({ id: "t2", title: "Eggs", now: T0 }),
    ]),
  );
  await b.sync();
  const seq = pa.seq;
  await a.sync();
  assert.equal(
    parseTasks(JSON.parse(a.io.taskFiles.get(list) ?? "[]")).length,
    2,
  );
  assert.equal(pa.seq, seq, "nothing was sent to the person's scope");
  assert.equal(a.io.taskFiles.get(`${V}/.tasks/index.json`), index);
  assert.equal(await a.sync(), 0);
});

// ── Known limits the mounts step must fix ───────────────────────────────────────────────────────────────────────────────────

test("sharing most of a vault is not a wiped vault: notes that moved to a share are on the disk, and a real wipe still stops the run", async () => {
  const pa = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh);
  for (let i = 0; i < 12; i++) putNote(a.io, `p${i}`, "Plans");
  putNote(a.io, "out");
  await a.personal();
  assert.equal(liveNotes(pa).length, 13);

  a.mount = { scope: "s", root: "Plans" };
  // 12 of the 13 known notes are no longer in the personal view, as many as the guard looks for: they are in the share's view, so
  // the run goes on and sends them as deleted from the personal scope
  await a.personal();
  assert.equal(liveNotes(pa).length, 1);
  await a.share();
  assert.equal(liveNotes(sh).length, 12);

  // The same count gone from the disk altogether is what the guard is for: nothing is sent
  for (const [path] of [...a.io.files])
    if (path.startsWith("Plans/")) a.io.files.delete(path);
  await assert.rejects(a.share(), VaultLooksWiped);
  assert.equal(liveNotes(sh).length, 12, "and nothing was deleted");
});

// ── Random: two people, three devices, one share ────────────────────────────────────────────────────────────────────────────

/** What a device holds, split by scope: a note inside the share's folder by the path under it, any other by its path. */
function view(d: Device, root: string) {
  const inside = new Map<string, string>();
  const outside = new Map<string, string>();
  // what the app shows: a trashed note whose id is live is hidden (vaultIoTauri's scan)
  const liveIds = new Set(
    [...d.io.files]
      .filter(([p]) => p.endsWith(".md") && !p.startsWith(".trash/"))
      .map(([, f]) => parseNoteFile(f.text).id),
  );
  for (const [path, f] of d.io.files) {
    if (!path.endsWith(".md")) continue;
    const item = parseNoteFile(f.text);
    const trashed = path.startsWith(".trash/");
    if (trashed && liveIds.has(item.id)) continue;
    const folder = trashed
      ? item.folderId
      : path.includes("/")
        ? path.slice(0, path.lastIndexOf("/"))
        : null;
    if (within(root, folder)) {
      const rel = toShare(root, folder);
      inside.set(
        `${trashed ? "trash " : ""}${item.id} in ${rel ?? "top"}`,
        item.body,
      );
    } else
      outside.set(
        `${trashed ? "trash " : ""}${item.id} in ${folder ?? "top"}`,
        item.body,
      );
  }
  return { inside, outside };
}

const show = (m: Map<string, string>) => JSON.stringify([...m].sort());

function randomRun(seed: number) {
  return async () => {
    const rand = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
    const pa = new FakeServer();
    const pb = new FakeServer();
    const sh = new FakeServer();
    const a1 = device(pa, sh, "a1");
    const a2 = device(pa, sh, "a2");
    const b1 = device(pb, sh, "b1");
    const devs = [a1, a2, b1];
    const rootOf = (d: Device) => (d === b1 ? "Team" : "Plans");
    for (const d of devs) {
      addDirs(d.io, rootOf(d));
      d.mount = { scope: "s", root: rootOf(d) };
    }
    const inside = (d: Device) => [rootOf(d), `${rootOf(d)}/Sub`];
    const outside = (d: Device) =>
      d === b1 ? ["", "Mine"] : ["", "Other", "Other/Deep"];
    const live = (d: Device) =>
      [...d.io.files.keys()].filter(
        (p) => p.endsWith(".md") && !p.startsWith(".trash/"),
      );
    const idOf = (p: string) => /-([A-Za-z0-9_]+)\.md$/.exec(p)?.[1] as string;
    const trace: string[] = [];
    // PARTITION_WATCH=n2 adds, after every sync, where that note is on the servers (r = revision, D = deleted, T = trashed) and on the disks
    const watchId = process.env.PARTITION_WATCH;
    const watch = (_d: Device, what: string) => {
      if (!watchId) return;
      // by the note's text, which a note keeps when it gets a new id
      const has = (text: string) => text.includes(`body of ${watchId}`);
      const st = (s: FakeServer) =>
        [...s.docs.values()]
          .filter((x) => has(x.payload) || x.id === watchId)
          .map(
            (x) =>
              `${x.id}:r${x.rev}${x.deleted ? "D" : ""}${notePayload(s, x.id)?.trashed ? "T" : ""}`,
          )
          .join(",") || "-";
      const disks = devs.map(
        (x) =>
          [...x.io.files]
            .filter(([, f]) => has(f.text))
            .map(([p]) => p)
            .join("+") || "-",
      );
      trace.push(
        `   [${what}] pa ${st(pa)} sh ${st(sh)} disks ${disks.join(" | ")}`,
      );
    };
    let n = 0;
    const created = new Set<string>();
    const deleted = new Set<string>();

    for (let step = 0; step < 70; step++) {
      const d = pick(devs);
      const name = d === a1 ? "a1" : d === a2 ? "a2" : "b1";
      const r = rand();
      const notes = live(d);
      if (r < 0.28) {
        const id = `n${++n}`;
        const dir = pick(rand() < 0.5 ? inside(d) : outside(d));
        putNote(d.io, id, dir);
        created.add(id);
        trace.push(`${name} create ${id} in ${dir || "top"}`);
      } else if (r < 0.43 && notes.length > 0) {
        const id = idOf(pick(notes));
        edit(d.io, id, `L${++n}`);
        trace.push(`${name} edit ${id}`);
      } else if (r < 0.6 && notes.length > 0) {
        const id = idOf(pick(notes));
        const dir = pick(rand() < 0.5 ? inside(d) : outside(d));
        move(d.io, id, dir);
        trace.push(`${name} move ${id} to ${dir || "top"}`);
      } else if (r < 0.65 && notes.length > 0) {
        const path = pick(notes);
        const item = parseNoteFile(d.io.files.get(path)?.text ?? "");
        d.io.files.delete(path);
        d.io.put(`.trash/${itemFileName(item)}`, serializeItem(item));
        trace.push(`${name} trash ${item.id}`);
      } else if (r < 0.7 && notes.length > 0) {
        const path = pick(notes);
        // a note that got a new id is still the note whose text it has
        deleted.add(
          /body of (n[0-9]+)/.exec(d.io.files.get(path)?.text ?? "")?.[1] ??
            idOf(path),
        );
        d.io.files.delete(path);
        trace.push(`${name} delete ${idOf(path)}`);
      } else {
        trace.push(`${name} sync`);
        await d.sync();
        watch(d, `${name} sync`);
      }
    }
    if (process.env.PARTITION_TRACE) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(process.env.PARTITION_TRACE, trace.join("\n"));
    }
    await settle(devs, (d) =>
      watch(d, `settle ${d === a1 ? "a1" : d === a2 ? "a2" : "b1"}`),
    );
    if (process.env.PARTITION_TRACE) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(process.env.PARTITION_TRACE, trace.join("\n"));
    }

    const why = `(seed ${seed})`;
    const v1 = view(a1, "Plans");
    const v2 = view(a2, "Plans");
    const vb = view(b1, "Team");
    assert.equal(
      show(v2.outside),
      show(v1.outside),
      `the person's devices differ ${why}`,
    );
    assert.equal(
      show(v2.inside),
      show(v1.inside),
      `the owner's devices differ inside the share ${why}`,
    );
    assert.equal(
      show(vb.inside),
      show(v1.inside),
      `the share differs between its members ${why}`,
    );

    // no note is in two scopes of one person: live (not trashed) in their own scope and in the share. Two people can each keep a copy of a note
    // they both moved out of the share, in their own scopes: that is one note each
    for (const [person, mine] of [
      ["A", [pa, sh]],
      ["B", [pb, sh]],
    ] as const)
      for (const id of created) {
        const where = mine.filter((s) => {
          const x = s.docs.get(id);
          return x && !x.deleted && notePayload(s, id)?.trashed !== true;
        });
        assert.ok(
          where.length <= 1,
          `${id} is live in ${where.length} scopes of ${person} ${why}: ${JSON.stringify(
            Object.fromEntries(
              [
                ["pa", pa],
                ["pb", pb],
                ["sh", sh],
              ].map(([k, s]) => {
                const x = (s as FakeServer).docs.get(id);
                return [
                  k,
                  x
                    ? `rev ${x.rev}${x.deleted ? " deleted" : ""}${notePayload(s as FakeServer, id)?.trashed ? " trashed" : ""}`
                    : "none",
                ];
              }),
            ),
          )} disks: ${devs
            .map((d) =>
              files(d.io)
                .filter((p) => p.endsWith(`-${id}.md`))
                .join("+"),
            )
            .join(" | ")}`,
        );
      }
    for (const d of devs) {
      const ids = live(d).map(idOf);
      assert.equal(
        new Set(ids).size,
        ids.length,
        `a note is twice on one disk ${why}`,
      );
    }
    // nothing that nobody deleted is lost: its text is on some device, live or in the trash (a member who moves a note out of the share
    // takes it to their own scope, so it need not be on the owner's disk, and a note that clashes with another of its id comes back under a new id)
    for (const id of created)
      if (!deleted.has(id))
        assert.ok(
          devs.some((d) =>
            [...d.io.files.values()].some((f) =>
              f.text.includes(`body of ${id}`),
            ),
          ),
          `${id} was lost ${why}`,
        );
  };
}

test("random edits, moves in and out, trash and deletes on three devices of two people end equal, per scope, with no note in two scopes", async () => {
  // PARTITION_SEED=7 runs one seed, PARTITION_TRACE=file writes what each device did (for finding out why a seed fails)
  const only = Number(process.env.PARTITION_SEED);
  if (only) return randomRun(only)();
  for (
    let seed = 1;
    seed <= (Number(process.env.PARTITION_SEEDS) || 40);
    seed++
  )
    try {
      await randomRun(seed)();
    } catch (err) {
      throw new Error(`seed ${seed}: ${(err as Error).message}`);
    }
}, 300_000);

// ── A note that is a share ──────────────────────────────────────────────────────────────────────────────────────────────────

test("a shared note is in the scope of its own wherever it is, a device puts it where it chose, and moving it there is its own business", async () => {
  const pa = new FakeServer();
  const pb = new FakeServer();
  const sh = new FakeServer();
  const a = device(pa, sh, "a");
  const b = device(pb, sh, "b");
  putNote(a.io, "n1", "Plans");
  putNote(a.io, "n2", "Plans");
  putNote(a.io, "n3");
  await a.sync();
  assert.deepEqual(liveNotes(pa), ["n1", "n2", "n3"]);

  a.mount = { scope: "s", note: "n1" };
  await a.sync();
  assert.deepEqual(liveNotes(pa), ["n2", "n3"], "gone from the person's own");
  assert.deepEqual(liveNotes(sh), ["n1"]);
  assert.equal(notePayload(sh, "n1")?.folderId, null);
  assert.equal(sh.docs.has("folders"), false, "a note has no folders");
  assert.ok(pathOf(a.io, "n1")?.startsWith("Plans/"), "the file did not move");

  // Ben puts it into the folder he chose, then moves it and edits it
  addDirs(b.io, "From Ann");
  b.mount = { scope: "s", note: "n1", place: "From Ann" };
  await settle([a, b]);
  assert.ok(pathOf(b.io, "n1")?.startsWith("From Ann/"));
  assert.deepEqual(liveNotes(pb), [], "not in Ben's own scope");
  move(b.io, "n1", "Keep");
  edit(b.io, "n1", "edited by ben");
  const before = sh.seq;
  await settle([a, b]);
  assert.ok(sh.seq > before);
  assert.match(
    a.io.files.get(pathOf(a.io, "n1") ?? "")?.text ?? "",
    /edited by ben/,
  );
  assert.ok(
    pathOf(a.io, "n1")?.startsWith("Plans/"),
    "Ann's stays in her folder",
  );
  assert.ok(
    pathOf(b.io, "n1")?.startsWith("Keep/"),
    "and Ben's where he put it",
  );

  // moving it again changes nothing in the share
  move(a.io, "n1", "Plans/2026");
  const seq = sh.seq;
  await settle([a, b]);
  assert.equal(sh.seq, seq);
  assert.deepEqual(liveNotes(pa), ["n2", "n3"]);
});

test("a shared note in the trash is in the trash on both devices, and one deleted for good is deleted on both", async () => {
  const sh = new FakeServer();
  const a = device(new FakeServer(), sh, "a");
  const b = device(new FakeServer(), sh, "b");
  putNote(a.io, "n1");
  a.mount = { scope: "s", note: "n1" };
  b.mount = { scope: "s", note: "n1", place: null };
  await settle([a, b]);
  assert.ok(pathOf(b.io, "n1") && !pathOf(b.io, "n1")?.startsWith(".trash/"));

  const path = pathOf(b.io, "n1") as string;
  const item = parseNoteFile(b.io.files.get(path)?.text ?? "");
  b.io.files.delete(path);
  b.io.put(`.trash/${itemFileName(item)}`, serializeItem(item));
  await settle([a, b]);
  assert.equal(notePayload(sh, "n1")?.trashed, true);
  assert.ok(pathOf(a.io, "n1")?.startsWith(".trash/"));

  for (const d of [a, b]) {
    const p = pathOf(d.io, "n1") as string;
    d.io.files.delete(p);
    if (d === a) break; // one device deletes it for good
  }
  await settle([a, b]);
  assert.equal(sh.docs.get("n1")?.deleted, true);
  assert.equal(pathOf(b.io, "n1"), undefined);
});

test("a doc in a share of a note that is not that note is the person's own note next to it, and a shared note is not in a shared folder's scope", async () => {
  const sh = new FakeServer();
  const pa = new FakeServer();
  const a = device(pa, sh, "a");
  putNote(a.io, "n1");
  a.mount = { scope: "s", note: "n1" };
  await a.sync();
  // someone puts another note into the share
  const c = device(new FakeServer(), sh, "c");
  putNote(c.io, "x1", "Team");
  c.mount = { scope: "s", root: "Team" };
  await c.sync();
  await a.sync();
  assert.ok(pathOf(a.io, "x1"), "it is a note of Ann's now");
  assert.equal(pathOf(a.io, "n1") !== undefined, true);
  await settle([a, c]);
  assert.ok(liveNotes(sh).includes("n1"));
  assert.ok(liveNotes(pa).includes("x1"), "and in her own scope");

  // the folder's view and the person's own leave a shared note out, wherever it is
  const io = new PartIo();
  putNote(io, "n1", "Plans");
  putNote(io, "n2", "Plans");
  putNote(io, "n3");
  const file = { readState: async () => null, writeState: async () => {} };
  const folder = shareFolderIo(
    io,
    () => "Plans",
    file,
    newId,
    () => new Set(["n1"]),
  );
  assert.deepEqual(
    (await folder.scan()).notes.map((n) => n.id),
    ["n2"],
  );
  const mounts: Mount[] = [
    { scope: "s", note: "n1", place: "From Ann" },
    { scope: "t", root: "Team" },
  ];
  const own = personalIo(io, V, () => mounts, { newId });
  assert.deepEqual((await own.scan()).notes.map((n) => n.id).sort(), [
    "n2",
    "n3",
  ]);
  assert.ok(own.elsewhere?.().has("n1"));
  assert.deepEqual([...(own.links?.() ?? [])].sort(), [
    ["From Ann", "s"],
    ["Team", "t"],
  ]);
});

test("the rules for a shared note: once, never in a shared folder, and a folder that holds one cannot be shared", () => {
  const note: Mount = { scope: "s", note: "n1" };
  const folder: Mount = { scope: "t", root: "Team" };
  assert.equal(checkNoteMount("n2", "Plans", [note, folder]), null);
  assert.equal(checkNoteMount("n2", null, [note, folder]), null);
  assert.equal(
    checkNoteMount("n1", "Plans", [note]),
    "That note is shared already.",
  );
  assert.equal(
    checkNoteMount("n2", "Team/Sub", [note, folder]),
    "That note is in a shared folder already.",
  );
  const folders = ["Plans", "Plans/2026", "Team"];
  assert.equal(checkMount("Plans", [], folders, ["Elsewhere", null]), null);
  assert.equal(
    checkMount("Plans", [], folders, ["Plans/2026"]),
    "A note in it is shared already.",
  );
  assert.equal(
    checkMount("Plans", [], folders, ["Plans"]),
    "A note in it is shared already.",
  );
});
