// src/lib/sync/vaultStore.test.ts
// The vault as the engine sees it, over a map of files: which files are read again, what is changed or gone, and what a payload
// from the server may and may not do to the vault.
import assert from "node:assert/strict";
import { beforeEach, test } from "vitest";
import { serializeItem } from "../fileFormat";
import { itemFileName } from "../itemPaths";
import type { TaskFs } from "../taskFiles";
import { sha256, syncVault } from "./engine";
import { FakeServer } from "./fakeServer";
import {
  imagesOf,
  type itemToPayload,
  noteJson,
  parseNotePayload,
} from "./payload";
import type { SyncState } from "./types";
import {
  createVaultStore,
  loadSyncState,
  type NoteFile,
  safeFolder,
  type VaultIo,
  VaultLooksWiped,
} from "./vaultStore";

const V = "/v";

class FakeIo implements VaultIo {
  files = new Map<string, { text: string; mtimeMs: number }>();
  folderList = new Set<string>();
  removedFolders: string[] = [];
  ranks: unknown = null;
  reads = 0;
  taskFiles = new Map<string, string>();
  images = new Map<string, string>();
  state: string | null = null;
  clock = 1;

  put(path: string, text: string) {
    this.files.set(path, { text, mtimeMs: this.clock++ });
  }
  note(
    id: string,
    over: Partial<Parameters<typeof itemToPayload>[0]> = {},
    dir = "",
  ) {
    const item = {
      id,
      title: `Note ${id}`,
      folderId: dir || null,
      body: `body of ${id}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...over,
    };
    const path = `${dir ? `${dir}/` : ""}${itemFileName(item)}`;
    this.put(path, serializeItem(item));
    return path;
  }

  async scan() {
    const notes: NoteFile[] = [];
    for (const [path, f] of this.files) {
      if (!path.endsWith(".md")) continue;
      const id = /-([A-Za-z0-9_]+)\.md$/.exec(path)?.[1];
      if (!id) continue;
      const trashed = path.startsWith(".trash/");
      const dir = path.includes("/")
        ? path.slice(0, path.lastIndexOf("/"))
        : "";
      notes.push({
        id,
        title: "",
        folderId: trashed || !dir ? null : dir,
        path,
        mtimeMs: f.mtimeMs,
        size: f.text.length,
        trashed,
      });
    }
    return { notes, folders: [...this.folderList].map((id) => ({ id })) };
  }
  async readNotes(files: NoteFile[]) {
    const out = new Map<string, string>();
    for (const f of files) {
      this.reads++;
      const file = this.files.get(f.path);
      if (file) out.set(f.id, file.text);
    }
    return out;
  }
  async saveNote(
    item: Parameters<VaultIo["saveNote"]>[0],
    trashed: boolean,
    old?: NoteFile,
  ) {
    const dir = trashed ? ".trash" : (item.folderId ?? "");
    const path = `${dir ? `${dir}/` : ""}${itemFileName(item)}`;
    this.put(path, serializeItem(item));
    if (old && old.path !== path) this.files.delete(old.path);
    return {
      id: item.id,
      title: item.title,
      folderId: item.folderId,
      path,
      mtimeMs: 0,
      size: 0,
      trashed,
    };
  }
  async removeNote(old: NoteFile) {
    this.files.delete(old.path);
  }
  async saveFolders(c: { create: string[]; remove: string[]; ranks: unknown }) {
    for (const id of c.create) this.folderList.add(id);
    for (const id of c.remove) {
      this.folderList.delete(id);
      this.removedFolders.push(id);
    }
    this.ranks = c.ranks;
  }
  tasks: TaskFs = {
    read: async (p) => this.taskFiles.get(p) ?? null,
    write: async (p, t) => void this.taskFiles.set(p, t),
    remove: async (p) => void this.taskFiles.delete(p),
  };
  async readImage(n: string) {
    return this.images.get(n) ?? null;
  }
  async hasImage(n: string) {
    return this.images.has(n);
  }
  async writeImage(n: string, d: string) {
    this.images.set(n, d);
  }
  async readState() {
    return this.state;
  }
  async writeState(t: string) {
    this.state = t;
  }
}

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

test("folders: the list creates what is missing and removes only an empty folder it no longer has", async () => {
  io.folderList.add("Old");
  io.folderList.add("Used");
  io.note("a1", {}, "Used");
  const store = createVaultStore(V, io);
  await store.write({
    id: "folders",
    kind: "folders",
    payload: JSON.stringify({
      v: 1,
      folders: [{ id: "New", order: 2 }, { id: "../bad" }],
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
