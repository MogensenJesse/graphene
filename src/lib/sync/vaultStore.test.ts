// The vault as the engine sees it, over a map of files: which files are read again, what is changed or gone, and what a payload
// from the server may and may not do to the vault.
import assert from "node:assert/strict";
import { beforeEach, test } from "vitest";
import { itemFileName } from "../vault/itemPaths";
import { sha256, syncVault } from "./engine";
import { imagesOf, noteJson, parseNotePayload } from "./payload";
import { FakeIo } from "./testing/fakeIo";
import { FakeServer } from "./testing/fakeServer";
import type { SyncState } from "./types";
import {
  createVaultStore,
  loadSyncState,
  safeFolder,
  VaultLooksWiped,
} from "./vaultStore";

const V = "/v";

let io: FakeIo;
beforeEach(() => {
  io = new FakeIo();
});

/** What the engine would have recorded after syncing every doc `changes` reports. */
async function recordAll(
  store: ReturnType<typeof createVaultStore>,
  state: SyncState,
) {
  const { changed } = await store.changes(state, sha256);
  for (const d of changed)
    state.docs[d.id] = { kind: d.kind, rev: 1, hash: await sha256(d.payload) };
}
const fresh = (): SyncState => ({ scope: "s", cursor: 0, docs: {} });

test("a first look reports every note, a second one reads nothing", async () => {
  for (const id of ["a1", "b2", "c3"]) io.note(id);
  const store = createVaultStore(V, io);
  const state = fresh();
  const first = await store.changes(state, sha256);
  assert.deepEqual(first.changed.map((d) => d.id).sort(), ["a1", "b2", "c3"]);
  await recordAll(store, state);
  // the files were read once to record them (no stamps yet), and a second round finds them unchanged...
  assert.deepEqual((await store.changes(state, sha256)).changed, []);
  // ...and now their stamps are known, so a third reads none
  io.reads = 0;
  assert.deepEqual((await store.changes(state, sha256)).changed, []);
  assert.equal(io.reads, 0);
});

test("a file touched without a change stays unchanged; a changed one is reported", async () => {
  const path = io.note("a1");
  const store = createVaultStore(V, io);
  const state = fresh();
  await recordAll(store, state);
  await store.changes(state, sha256); // learns the stamp
  const text = io.files.get(path)?.text ?? "";
  io.put(path, text); // same text, newer time
  assert.deepEqual((await store.changes(state, sha256)).changed, []);
  io.put(path, text.replace("body of a1", "new text"));
  const { changed } = await store.changes(state, sha256);
  assert.equal(changed.length, 1);
  assert.equal(parseNotePayload(changed[0].payload)?.body, "new text");
});

test("a note put in the trash is the same doc with trashed set", async () => {
  const path = io.note("a1");
  const store = createVaultStore(V, io);
  const state = fresh();
  await recordAll(store, state);
  const text = io.files.get(path)?.text ?? "";
  io.files.delete(path);
  io.put(
    `.trash/${itemFileName({ id: "a1", title: "Note a1" } as never)}`,
    text,
  );
  const { changed, gone } = await store.changes(state, sha256);
  assert.deepEqual(gone, []);
  assert.equal(parseNotePayload(changed[0].payload)?.trashed, true);
});

test("a deleted note is gone, but a vault that lost nearly everything is refused", async () => {
  const paths = Array.from({ length: 12 }, (_, i) => io.note(`n${i}`));
  const store = createVaultStore(V, io);
  const state = fresh();
  await recordAll(store, state);
  io.files.delete(paths[0]);
  assert.deepEqual((await store.changes(state, sha256)).gone, [
    { id: "n0", kind: "note" },
  ]);
  for (const p of paths) io.files.delete(p);
  await assert.rejects(store.changes(state, sha256), VaultLooksWiped);
});

test("a file that cannot be read now is not taken for a delete or a change", async () => {
  const path = io.note("a1");
  const store = createVaultStore(V, io);
  const state = fresh();
  await recordAll(store, state);
  io.put(path, io.files.get(path)?.text ?? ""); // new stamp, so it is read
  const read = io.readNotes.bind(io);
  io.readNotes = async () => new Map(); // the read fails
  const { changed, gone } = await store.changes(state, sha256);
  assert.deepEqual([changed, gone], [[], []]);
  io.readNotes = read;
});

test("a note that is there but cannot be read stops the sync of its doc; it is not a note that was deleted here", async () => {
  io.note("a1");
  io.note("a2");
  const store = createVaultStore(V, io);
  await store.changes(fresh(), sha256);
  io.readNotes = async () => new Map();
  await assert.rejects(store.read("a1", "note"), /Note a1|cannot be read/);
  assert.equal(await store.read("zz", "note"), null); // one that is not there is
});

test("a note's extra frontmatter lines are written to its file and read back", async () => {
  const store = createVaultStore(V, io);
  const payload = noteJson({
    title: "Plan",
    folderId: null,
    body: "x",
    createdAt: "c",
    updatedAt: "u",
    extra: ["tags: [a]", "aliases:", "  - y"],
  });
  assert.equal(await store.write({ id: "e1", kind: "note", payload }), payload);
  const file = io.files.get(itemFileName({ id: "e1", title: "Plan" } as never));
  assert.match(
    file?.text ?? "",
    /\nupdatedAt: u\ntags: \[a\]\naliases:\n {2}- y\n---\nx$/,
  );
  assert.equal((await store.read("e1", "note"))?.payload, payload);
});

test("writing a note: what comes back is what reading it gives, and a move takes the old file along", async () => {
  const store = createVaultStore(V, io);
  const payload = noteJson({
    title: "  Plan  ",
    folderId: "Work",
    body: "line one\r\nline two",
    createdAt: "c",
    updatedAt: "u",
  });
  const back = await store.write({ id: "a1", kind: "note", payload });
  const read = await store.read("a1", "note");
  assert.equal(read?.payload, back);
  assert.equal(store.normalize("note", back), back);
  // a new title and folder: the first file goes
  await store.write({
    id: "a1",
    kind: "note",
    payload: noteJson({
      title: "Plan 2",
      folderId: null,
      body: "x",
      createdAt: "c",
      updatedAt: "u2",
    }),
  });
  assert.deepEqual(
    [...io.files.keys()],
    [itemFileName({ id: "a1", title: "Plan 2" } as never)],
  );
  // into the trash: the file moves there with the newest text
  await store.write({
    id: "a1",
    kind: "note",
    payload: noteJson({
      title: "Plan 2",
      folderId: null,
      body: "y",
      createdAt: "c",
      updatedAt: "u3",
      trashed: true,
    }),
  });
  assert.deepEqual(
    [...io.files.keys()],
    [`.trash/${itemFileName({ id: "a1", title: "Plan 2" } as never)}`],
  );
  assert.equal(
    parseNotePayload((await store.read("a1", "note"))?.payload ?? "")?.body,
    "y",
  );
});

test("a payload from the server cannot name a file outside the vault or add frontmatter", async () => {
  const store = createVaultStore(V, io);
  assert.equal(safeFolder("../../etc"), null);
  assert.equal(safeFolder("a/../b"), null);
  assert.equal(safeFolder("/abs"), null);
  assert.equal(safeFolder(".hidden/x"), null);
  assert.equal(safeFolder("attachments"), null);
  assert.equal(safeFolder("Work/Plans"), "Work/Plans");

  await store.write({
    id: "a1",
    kind: "note",
    payload: noteJson({
      title: "ok\nfolderId: ../../x",
      folderId: "../../x",
      body: "b",
      createdAt: "c\nid: evil",
      updatedAt: "u",
    }),
  });
  const [path] = [...io.files.keys()];
  assert.ok(!path.includes(".."));
  const text = io.files.get(path)?.text ?? "";
  assert.equal(
    text.split("\n").filter((l) => l.startsWith("folderId:")).length,
    1,
  );
  assert.ok(!text.includes("id: evil"));

  // an id that is not a plain id is not written at all
  await store.write({
    id: "../x",
    kind: "note",
    payload: noteJson({
      title: "t",
      folderId: null,
      body: "",
      createdAt: "",
      updatedAt: "",
    }),
  });
  await store.write({ id: "a b", kind: "tasklist", payload: "{}" });
  assert.equal(io.files.size, 1);
  assert.equal(io.taskFiles.size, 0);
});

test("tasks: the index and each list are docs; a list file that disappears is gone, the index never is", async () => {
  const file = (tasks: object[]) => JSON.stringify({ version: 1, tasks });
  const task = {
    id: "t1",
    title: "x",
    done: false,
    steps: [],
    createdAt: "c",
    updatedAt: "u",
  };
  io.taskFiles.set(
    "/v/.tasks/index.json",
    JSON.stringify({
      version: 1,
      groups: [],
      lists: [
        { id: "tasks", name: "Tasks" },
        { id: "l2", name: "Two" },
      ],
    }),
  );
  io.taskFiles.set("/v/.tasks/tasks.json", file([task]));
  io.taskFiles.set("/v/.tasks/l2.json", file([]));
  const store = createVaultStore(V, io);
  const state = fresh();
  const first = await store.changes(state, sha256);
  assert.deepEqual(first.changed.map((d) => `${d.kind}:${d.id}`).sort(), [
    "taskindex:index",
    "tasklist:l2",
    "tasklist:tasks",
  ]);
  await recordAll(store, state);
  assert.deepEqual((await store.changes(state, sha256)).changed, []);
  io.taskFiles.delete("/v/.tasks/l2.json");
  io.taskFiles.delete("/v/.tasks/index.json");
  const { gone } = await store.changes(state, sha256);
  assert.deepEqual(gone, [{ id: "l2", kind: "tasklist" }]);
  // the other side's list is written through the task file layer, in its normal form
  const text = await store.write({
    id: "l3",
    kind: "tasklist",
    payload: file([task]),
  });
  assert.equal(io.taskFiles.get("/v/.tasks/l3.json"), text);
  await store.remove("l3", "tasklist");
  assert.equal(io.taskFiles.has("/v/.tasks/l3.json"), false);
  await store.remove("index", "taskindex"); // never removed by the other side
});

test("tasks: the default list syncs in a vault that has no index file yet", async () => {
  io.taskFiles.set(
    "/v/.tasks/tasks.json",
    JSON.stringify({
      version: 1,
      tasks: [
        {
          id: "t1",
          title: "x",
          done: false,
          steps: [],
          createdAt: "c",
          updatedAt: "u",
        },
      ],
    }),
  );
  const store = createVaultStore(V, io);
  const state = fresh();
  const { changed } = await store.changes(state, sha256);
  assert.deepEqual(
    changed.map((d) => `${d.kind}:${d.id}`),
    ["tasklist:tasks"],
  );
  // and with no file at all there is nothing to send, and nothing gone
  io.taskFiles.clear();
  assert.deepEqual(await store.changes(fresh(), sha256), {
    changed: [],
    gone: [],
  });
});

test("folders: the list creates what is missing and removes only an empty folder it no longer has", async () => {
  io.folderList.add("Old");
  io.folderList.add("Used");
  io.note("a1", {}, "Used");
  const store = createVaultStore(V, io);
  await store.write({
    id: "folders",
    kind: "folders",
    payload: JSON.stringify({
      v: 2,
      folders: [
        { id: "f~newfolder01", name: "New", parent: null, order: 2 },
        { id: "f~badfolder01", name: "../bad", parent: null },
      ],
    }),
  });
  assert.ok(io.folderList.has("New"));
  assert.ok(!io.folderList.has("../bad"));
  assert.deepEqual(io.removedFolders, ["Old"]); // "Used" still holds a note
  assert.deepEqual(io.ranks, [{ id: "New", order: 2 }]);
});

test("images: the names a note uses, and the file calls pass through", async () => {
  const store = createVaultStore(V, io);
  const payload = noteJson({
    title: "t",
    folderId: null,
    body: "![](attachments/abcDEF1234.png)",
    createdAt: "",
    updatedAt: "",
  });
  assert.deepEqual(store.imagesIn("note", payload), ["abcDEF1234.png"]);
  assert.deepEqual(imagesOf("tasklist", "{}"), []);
  await store.writeImage("abcDEF1234.png", "QUJD");
  assert.equal(await store.hasImage("abcDEF1234.png"), true);
  assert.equal(await store.readImage("abcDEF1234.png"), "QUJD");
});

test("the saved state loads back, and a damaged one is none", async () => {
  const store = createVaultStore(V, io);
  const state: SyncState = {
    scope: "s1",
    cursor: 7,
    docs: { a: { kind: "note", rev: 2, hash: "h", stamp: "x" } },
  };
  await store.save(state);
  assert.deepEqual(await loadSyncState(io), state);
  io.state = "{not json";
  assert.equal(await loadSyncState(io), null);
  io.state = JSON.stringify({ scope: 3 });
  assert.equal(await loadSyncState(io), null);
  io.state = null;
  assert.equal(await loadSyncState(io), null);
});

// ── The engine and the store together ──────────────────────────────────────────────────────────────────────────────────────

test("two vaults sync through the engine, and nothing is sent twice", async () => {
  const server = new FakeServer();
  let copies = 0;
  const device = () => {
    const dio = new FakeIo();
    const store = createVaultStore(V, dio);
    const state = fresh();
    return {
      io: dio,
      sync: () =>
        syncVault(
          {
            remote: server.remote(),
            local: store,
            newId: () => `copy${++copies}`,
          },
          state,
        ),
    };
  };
  const a = device();
  const b = device();

  a.io.folderList.add("Work");
  a.io.note(
    "n1",
    { title: "Hello", body: "![](attachments/abcDEF1234.png)\r\ntext" },
    "Work",
  );
  a.io.note("n2", { body: "second" });
  a.io.images.set("abcDEF1234.png", "QUJD");
  a.io.taskFiles.set(
    "/v/.tasks/index.json",
    JSON.stringify({
      version: 1,
      groups: [],
      lists: [{ id: "tasks", name: "Tasks" }],
    }),
  );
  a.io.taskFiles.set(
    "/v/.tasks/tasks.json",
    JSON.stringify({
      version: 1,
      tasks: [
        {
          id: "t1",
          title: "x",
          done: false,
          steps: [],
          createdAt: "c",
          updatedAt: "u",
        },
      ],
    }),
  );
  await a.sync();
  const uploaded = server.seq;
  await b.sync();
  assert.equal(server.seq, uploaded); // the other side wrote it all and found nothing of its own to send
  assert.deepEqual(
    [...b.io.files.keys()].sort(),
    [
      `${"Work"}/${itemFileName({ id: "n1", title: "Hello" } as never)}`,
      itemFileName({ id: "n2", title: "Note n2" } as never),
    ].sort(),
  );
  assert.ok(b.io.folderList.has("Work"));
  assert.equal(b.io.images.get("abcDEF1234.png"), "QUJD");
  assert.equal(
    JSON.parse(b.io.taskFiles.get("/v/.tasks/tasks.json") ?? "{}").tasks[0]
      .title,
    "x",
  );

  // everything written on the other side reads back as it was sent: a full round sends no change
  const seq = server.seq;
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(server.seq, seq);

  // an edit, a move to the trash and a deleted list travel, one change each
  const path = [...b.io.files.keys()].find((p) => p.includes("n1")) ?? "";
  b.io.put(
    path,
    (b.io.files.get(path)?.text ?? "").replace("text", "more text"),
  );
  await b.sync();
  await a.sync();
  assert.ok([...a.io.files.values()].some((f) => f.text.includes("more text")));
  assert.equal(server.seq, seq + 1);

  const n2 = [...a.io.files.keys()].find((p) => p.includes("n2")) ?? "";
  const text = a.io.files.get(n2)?.text ?? "";
  a.io.files.delete(n2);
  a.io.put(`.trash/${n2}`, text);
  await a.sync();
  await b.sync();
  assert.deepEqual(
    [...b.io.files.keys()].filter((p) => p.includes("n2")),
    [`.trash/${n2}`],
  );
  assert.equal(server.seq, seq + 2);
});
