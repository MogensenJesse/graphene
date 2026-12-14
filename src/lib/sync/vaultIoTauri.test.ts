// The app's disk side of the vault store, with lib/vault/itemFiles, trash, folderDirs and the fs plugin replaced: which write is called for a note, which old
// file is removed after it, how a live and a trashed note are listed together, and what an image name may be.
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";

const calls = vi.hoisted(() => ({
  log: [] as string[],
  /** What the fs plugin lists in a directory, and the directories it was asked to remove */
  dirs: new Map<string, string[]>(),
  removed: [] as string[],
}));
const store = vi.hoisted(() => ({
  live: {
    items: [] as unknown[],
    files: new Map<string, unknown>(),
    folders: [] as unknown[],
  },
  trash: { items: [] as unknown[], files: new Map<string, unknown>() },
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async () => false,
  mkdir: async () => {},
  readDir: async (p: string) =>
    (calls.dirs.get(p) ?? []).map((name) => ({ name })),
  readFile: async () => new Uint8Array([65, 66, 67]),
  readTextFile: async () => {
    throw new Error("none");
  },
  remove: async (p: string) => void calls.removed.push(p),
  rename: async () => {},
  writeFile: async (p: string) => void calls.log.push(`writeFile ${p}`),
  writeTextFile: async () => {},
}));
vi.mock("../vault/folderDirs", () => ({
  createFolderDir: async (_v: string, f: { id: string }) =>
    void calls.log.push(`mkdir ${f.id}`),
  moveFolderDir: async (_v: string, from: string, to: string) =>
    void calls.log.push(`move ${from} ${to}`),
  deleteFolderDir: async (_v: string, id: string) => {
    calls.log.push(`rmdir ${id}`);
    return `/v/.trash/${id}`;
  },
  writeFolderOrder: async (_v: string, f: { id: string; order?: number }[]) =>
    void calls.log.push(
      `order ${f.map((x) => `${x.id}=${x.order}`).join(",")}`,
    ),
}));
vi.mock("../vault/itemFiles", () => ({
  loadVault: async () => store.live,
  removeNoteFile: async (_v: string, p: string) =>
    void calls.log.push(`remove ${p}`),
  saveItem: async (_v: string, i: { id: string }) =>
    void calls.log.push(`save ${i.id}`),
}));
vi.mock("../vault/trash", () => ({
  loadTrash: async () => store.trash,
  saveTrashedItem: async (_v: string, i: { id: string }) =>
    void calls.log.push(`trash ${i.id}`),
}));
vi.mock("../vault/writeTracking", () => ({
  writeState: () => ({ seq: 0, pending: 0 }),
}));
vi.mock("../vault/vaultRoot", () => ({ requireRoot: async () => {} }));
vi.mock("../vault/vaultScan", () => ({
  readBodies: async (_v: string, ids: string[]) => ({
    bodies: new Map(ids.map((id) => [id, `text ${id}`])),
    errors: new Map(),
  }),
}));

const { vaultIoTauri } = await import("./vaultIoTauri");
const V = "/v";
const item = (id: string, title = "T", folderId: string | null = null) => ({
  id,
  title,
  folderId,
  body: "",
  createdAt: "",
  updatedAt: "",
});

beforeEach(() => {
  calls.log.length = 0;
  calls.dirs.clear();
  calls.removed.length = 0;
  store.live = { items: [], files: new Map(), folders: [] };
  store.trash = { items: [], files: new Map() };
});

test("live and trashed notes are listed together, and a live id hides a trashed one", async () => {
  store.live.items = [item("a1", "A"), item("b2", "B", "Work")];
  store.live.files = new Map([
    ["a1", { path: "a-a1.md", mtimeMs: 1, size: 10 }],
    ["b2", { path: "Work/b-b2.md", mtimeMs: 2, size: 20 }],
  ]);
  store.live.folders = [
    { id: "Work", name: "Work", parentId: null, order: 3 },
    { id: "Empty" },
  ];
  store.trash.items = [item("a1", "A"), item("c3", "C")];
  store.trash.files = new Map([
    ["a1", { path: ".trash/a-a1.md", mtimeMs: 3, size: 1 }],
    ["c3", { path: ".trash/c-c3.md", mtimeMs: 4, size: 2 }],
  ]);
  const { notes, folders } = await vaultIoTauri(V).scan();
  assert.deepEqual(
    notes.map((n) => [n.id, n.trashed, n.path]),
    [
      ["a1", false, "a-a1.md"],
      ["b2", false, "Work/b-b2.md"],
      ["c3", true, ".trash/c-c3.md"],
    ],
  );
  assert.deepEqual(folders, [{ id: "Work", order: 3 }, { id: "Empty" }]);
});

test("a note that moved leaves its old file; one that stayed does not", async () => {
  const io = vaultIoTauri(V);
  const was = {
    id: "a1",
    title: "T",
    folderId: null,
    path: "t-a1.md",
    mtimeMs: 1,
    size: 1,
    trashed: false,
  };
  await io.saveNote(item("a1", "T"), false, was); // same place
  await io.saveNote(item("a1", "New title"), false, was); // new name
  await io.saveNote(item("a1", "T"), true, was); // into the trash
  await io.saveNote(item("a1", "T", "Work"), false, {
    ...was,
    path: ".trash/t-a1.md",
    trashed: true,
  }); // out of it
  await io.saveNote(item("a1", "T"), false, { ...was, path: "T-A1.md" }); // case only: one file on Windows
  assert.deepEqual(calls.log, [
    "save a1",
    "save a1",
    "remove t-a1.md",
    "trash a1",
    "remove t-a1.md",
    "save a1",
    "remove .trash/t-a1.md",
    "save a1",
  ]);
});

test("a folder renamed on another device is a move of the directory, in one call", async () => {
  await vaultIoTauri(V).renameFolder("Work", "Docs/Work");
  assert.deepEqual(calls.log, ["move Work Docs/Work"]);
});

test("folders: made, removed, and the ranks written whole", async () => {
  await vaultIoTauri(V).saveFolders({
    create: ["New"],
    remove: ["Old"],
    ranks: [{ id: "New", order: 1 }, { id: "Keep" }],
  });
  assert.deepEqual(calls.log, [
    "mkdir New",
    "rmdir Old",
    "order New=1,Keep=undefined",
  ]);
});

test("a folder a sync takes away leaves no empty directory in the trash, and one with something in it stays", async () => {
  calls.dirs.set("/v/.trash/Full", ["left.txt"]);
  await vaultIoTauri(V).saveFolders({
    create: [],
    remove: ["Empty", "Full"],
    ranks: [],
  });
  assert.deepEqual(calls.removed, ["/v/.trash/Empty"]);
});

test("images: only plain names, bytes travel as base64", async () => {
  const io = vaultIoTauri(V);
  assert.equal(await io.readImage("../secret.png"), null);
  assert.equal(await io.readImage("abcDEF1234.png"), "QUJD");
  assert.equal(await io.hasImage("../x.png"), false);
  await io.writeImage("../x.png", "QUJD");
  await io.writeImage("abcDEF1234.png", "QUJD");
  assert.deepEqual(calls.log, ["writeFile /v/attachments/abcDEF1234.png.tmp"]);
});

test("a read gives the whole file: the scan's title and dates, the text that was read", async () => {
  store.live.items = [
    {
      ...item("a1", "My title", "Work"),
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  store.live.files = new Map([
    ["a1", { path: "Work/my-title-a1.md", mtimeMs: 1, size: 10 }],
  ]);
  const io = vaultIoTauri(V);
  const { notes } = await io.scan();
  const text = (await io.readNotes(notes)).get("a1") ?? "";
  const { parseNoteFile } = await import("../fileFormat");
  const read = parseNoteFile(text);
  assert.equal(read.id, "a1");
  assert.equal(read.title, "My title");
  assert.equal(read.folderId, "Work");
  assert.equal(read.createdAt, "2026-01-01T00:00:00.000Z");
  assert.equal(read.body, "text a1");
});
