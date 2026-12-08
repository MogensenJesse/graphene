// src/lib/sync/fakeIo.ts
// A vault in memory behind VaultIo, for the tests. Not part of the app.
import assert from "node:assert/strict";
import { parseNoteFile, serializeItem } from "../fileFormat";
import { itemFileName } from "../itemPaths";
import type { TaskFs } from "../taskFiles";
import type { itemToPayload } from "./payload";
import type { ShareDisk } from "./shares";
import type { NoteFile, VaultIo } from "./vaultStore";

export class FakeIo implements VaultIo {
  files = new Map<string, { text: string; mtimeMs: number }>();
  folderList = new Set<string>();
  removedFolders: string[] = [];
  renamed: [string, string][] = [];
  ranks: unknown = null;
  reads = 0;
  taskFiles = new Map<string, string>();
  images = new Map<string, string>();
  state: string | null = null;
  clock = 1;
  /** The share records (shares.ts) by scope, and the disk side that reads them. */
  shareFiles = new Map<string, string>();
  shareDisk: ShareDisk = {
    list: async () => [...this.shareFiles.keys()],
    read: async (scope) => this.shareFiles.get(scope) ?? null,
    write: async (scope, text) => void this.shareFiles.set(scope, text),
    remove: async (scope) => void this.shareFiles.delete(scope),
    makeFolder: async (path) => {
      for (
        let at = path;
        at;
        at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : ""
      )
        this.folderList.add(at);
    },
  };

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
      // the id is in the front matter, as the real scan reads it: a nanoid can hold "-", which the file name cannot tell from the title
      const id =
        parseNoteFile(f.text).id || /-([A-Za-z0-9_]+)\.md$/.exec(path)?.[1];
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
    const rank = new Map(
      ((this.ranks ?? []) as { id: string; order?: number }[]).map((r) => [
        r.id,
        r.order,
      ]),
    );
    return {
      notes,
      folders: [...this.folderList].map((id) => {
        const order = rank.get(id);
        return order === undefined ? { id } : { id, order };
      }),
    };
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
    // Writing into a folder makes it, with the folders above it, as the real disk does
    if (dir && !trashed)
      for (
        let at = dir;
        at;
        at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : ""
      )
        this.folderList.add(at);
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
  async renameFolder(from: string, to: string) {
    const under = (p: string) => p === from || p.startsWith(`${from}/`);
    const after = (p: string) => to + p.slice(from.length);
    for (const [path, file] of [...this.files])
      if (under(path)) {
        this.files.delete(path);
        this.files.set(after(path), file);
      }
    for (const id of [...this.folderList])
      if (under(id)) {
        this.folderList.delete(id);
        this.folderList.add(after(id));
      }
    this.ranks = ((this.ranks ?? []) as { id: string; order?: number }[]).map(
      (r) => (under(r.id) ? { ...r, id: after(r.id) } : r),
    );
    this.renamed.push([from, to]);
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

/**
 * The in-memory vault, with what the real scan (vaultIoTauri) gives and the fake does not: a trashed note's remembered folder, and no
 * trashed note whose id is live (decided on the whole disk, before any view hides part of it).
 */
export class PartIo extends FakeIo {
  override async scan() {
    const s = await super.scan();
    const live = new Set(s.notes.filter((n) => !n.trashed).map((n) => n.id));
    s.notes = s.notes.filter((n) => !(n.trashed && live.has(n.id)));
    for (const n of s.notes)
      if (n.trashed)
        n.folderId = parseNoteFile(this.files.get(n.path)?.text ?? "").folderId;
    return s;
  }
}

export const addDirs = (io: FakeIo, dir: string) => {
  for (
    let at = dir;
    at;
    at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : ""
  )
    io.folderList.add(at);
};

export const pathOf = (io: FakeIo, id: string) =>
  // the live file first: the app's scan hides a trashed note whose id is live, so a person never picks the trashed one
  [...io.files.keys()]
    .sort(
      (a, b) =>
        Number(a.startsWith(".trash/")) - Number(b.startsWith(".trash/")),
    )
    .find((p) => p.endsWith(`-${id}.md`));

/** Moves a note's file to another folder, as the app does: the same note, a new path. */
export function move(io: FakeIo, id: string, to: string) {
  const from = pathOf(io, id);
  assert.ok(from, `no file for ${id}`);
  const item = parseNoteFile(io.files.get(from)?.text ?? "");
  io.files.delete(from);
  addDirs(io, to);
  io.note(
    id,
    {
      title: item.title,
      body: item.body,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    },
    to,
  );
}

export function edit(io: FakeIo, id: string, line: string) {
  const path = pathOf(io, id);
  assert.ok(path, `no file for ${id}`);
  const item = parseNoteFile(io.files.get(path)?.text ?? "");
  io.put(path, serializeItem({ ...item, body: `${item.body}\n${line}` }));
}
