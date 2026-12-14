// What happens to a vault's notes, folders and task lists when part of it is shared; partition.test.ts runs the real engine and store over it.
//
// A share is not a new engine, it is a second *view of the same disk*. The engine and the vault store only talk to the disk through
// `VaultIo`, so a view that hides some of it and shows the rest under other paths is enough to run one sync per scope (the one
// exception is the store's wipe guard: see the FINDING test):
//   - `personalIo`: the vault without the mounted folders' contents and the shared task lists. The mounted folder itself stays (empty to
//     this view), so it keeps its place and name among the person's folders on every device.
//   - `shareFolderIo`: only what is in one mounted folder, with paths relative to it, so two members can have it under different names.
//   - `shareListIo`: only one task list's file.
//   - `shareNoteIo`: only one note, found by its id wherever it is on the disk. The personal view hides it, and so does a shared folder's.
// Where a note belongs is decided by where it is: moving a file from one view to the other is, for the engine, a delete in one scope
// and a new doc in the other.
import type { Item } from "../../types";
import { parseNoteFile, serializeItem } from "../fileFormat";
import { dirOf, fileName, joinPath } from "../paths";
import { TASKS_DIR, type TaskFs } from "../tasks/taskFiles";
import type { SyncState } from "./types";
import { type NoteFile, safeFolder, type VaultIo } from "./vaultStore";

/** A folder of the vault whose contents are a share. `root` is its path in the vault, as the personal scope knows it. */
export interface FolderMount {
  scope: string;
  root: string;
}

/** A task list that is a share (the list's file; its entry in the task index stays personal, for ordering and grouping). */
export interface ListMount {
  scope: string;
  list: string;
}

/**
 * One note that is a share: the note with this id, wherever it is in the vault, live or in the trash. `place` is the folder it was put
 * into on this device when it was accepted (null: the top of the vault), which the account's other devices put it into too (`links`).
 */
export interface NoteMount {
  scope: string;
  note: string;
  place?: string | null;
}

export type Mount = FolderMount | ListMount | NoteMount;

export const isFolderMount = (m: Mount): m is FolderMount => "root" in m;
export const isListMount = (m: Mount): m is ListMount => "list" in m;
export const isNoteMount = (m: Mount): m is NoteMount => "note" in m;

/** Whether `path` is the folder `root` or lies under it. */
export const within = (root: string, path: string | null): boolean =>
  path !== null && (path === root || path.startsWith(`${root}/`));

const below = (root: string, path: string | null): path is string =>
  path?.startsWith(`${root}/`) === true;

/** The folder a note is in: where its file is, or, for a note in the trash, the folder it will go back to. */
export const noteFolder = (n: NoteFile): string | null =>
  n.trashed ? n.folderId : dirOf(n.path);

/** The mount whose folder holds this folder (the folder itself or one under it), or null: the note is the person's own. */
export function mountOf(
  folder: string | null,
  mounts: readonly Mount[],
): FolderMount | null {
  let best: FolderMount | null = null;
  for (const m of mounts)
    if (
      isFolderMount(m) &&
      within(m.root, folder) &&
      (!best || m.root.length > best.root.length)
    )
      best = m;
  return best;
}

/** A path inside the mounted folder as the share sees it: relative to the root, and null for the root itself. */
export function toShare(root: string, path: string | null): string | null {
  return path !== null && below(root, path)
    ? path.slice(root.length + 1)
    : null;
}

/** The other way: null is the root. A path from the share that is not a safe relative folder is the root (the store checks it first). */
export function fromShare(root: string, rel: string | null): string {
  if (rel === null) return root;
  return safeFolder(rel) === rel ? `${root}/${rel}` : root;
}

/**
 * Why `root` cannot be shared now, in plain words, or null when it can. Shares never nest and never overlap: a note would
 * be in two scopes. `folders` are the folders that exist (the vault itself cannot be shared: it is a scope already); `notes` are the
 * folders the shared notes are in (null: the top of the vault), since a folder with one of them in it would hold it in two scopes.
 */
export function checkMount(
  root: string,
  mounts: readonly Mount[],
  folders: readonly string[],
  notes: readonly (string | null)[] = [],
): string | null {
  if (safeFolder(root) !== root) return "That is not a folder of the vault.";
  if (!folders.includes(root)) return "That folder is not in the vault.";
  const low = root.toLowerCase();
  for (const m of mounts) {
    if (!isFolderMount(m)) continue;
    const other = m.root.toLowerCase();
    if (low === other || low.startsWith(`${other}/`))
      return "That folder is in a share already.";
    if (other.startsWith(`${low}/`)) return "A folder in it is shared already.";
  }
  if (notes.some((f) => within(root, f)))
    return "A note in it is shared already.";
  return null;
}

/** Why the note with this id, in `folder` (null: the top of the vault), cannot be shared now, or null when it can. */
export function checkNoteMount(
  note: string,
  folder: string | null,
  mounts: readonly Mount[],
): string | null {
  if (mounts.some((m) => isNoteMount(m) && m.note === note))
    return "That note is shared already.";
  if (mountOf(folder, mounts))
    return "That note is in a shared folder already.";
  return null;
}

/**
 * The mounts after the directory `from` was renamed or moved to `to`: a mount's root follows its folder, and so does one under it.
 * The engine cannot tell a renamed mount root from a deleted one by itself (the notes that would show it are hidden from the personal
 * view), so whoever renames a folder tells the mounts: the personal view's `onMoved`, and the app's own rename.
 */
export function moveMounts(
  mounts: readonly Mount[],
  from: string,
  to: string,
): Mount[] {
  return mounts.map((m) =>
    isFolderMount(m) && within(from, m.root)
      ? { ...m, root: to + m.root.slice(from.length) }
      : m,
  );
}

/** The share's folder is not in the vault: a sync would read it as every note deleted, for every member. It stops instead. */
export class MountMissing extends Error {
  constructor(root: string) {
    super(
      `The shared folder "${root}" is not in the vault, so it was not synced. Nothing was changed for the others.`,
    );
  }
}

const noTasks: TaskFs = {
  read: async () => null,
  write: async () => {},
  remove: async () => {},
};

/** Where the sync state of a view lives (`.graphene/sync.json` for the personal one, `.graphene/shares/<scope>.json` for a share). */
export interface StateFile {
  readState(): Promise<string | null>;
  writeState(text: string): Promise<void>;
}

const listFile = (vault: string, id: string) =>
  joinPath(vault, TASKS_DIR, `${id}.json`);

/**
 * The vault as the personal scope sees it. `mounts` is asked at each call, so a root that moved during a run (a rename that came
 * from another device) is the new one at the next scan.
 */
export function personalIo(
  io: VaultIo,
  vault: string,
  mounts: () => readonly Mount[],
  deps: {
    /** An id for a note that has to become a new note (see `saveNote`). */
    newId: () => string;
    /** Told when a directory was renamed or moved, so the mounts can follow (`moveMounts`). */
    onMoved?: (from: string, to: string) => void;
  },
): VaultIo {
  const roots = () =>
    mounts()
      .filter(isFolderMount)
      .map((m) => m.root);
  /** The ids of the notes (live or in the trash) in the mounted folders, as the last scan found them. */
  const inShares = new Set<string>();
  /** The mounted folder or something in it. */
  const inside = (p: string | null) => roots().some((r) => within(r, p));
  /** Something in a mounted folder, not the folder itself: the personal scope has no folder there. */
  const underneath = (p: string | null) => roots().some((r) => below(r, p));
  /** The ids of the notes that are shares of their own. */
  const sharedNotes = () =>
    new Set(
      mounts()
        .filter(isNoteMount)
        .map((m) => m.note),
    );
  const hidden = (path: string) => {
    for (const m of mounts()) {
      if (!isListMount(m)) continue;
      const f = listFile(vault, m.list);
      if (path === f || path === `${f}.bak`) return true;
    }
    return false;
  };
  const tasks: TaskFs = {
    read: async (p) => (hidden(p) ? null : io.tasks.read(p)),
    write: async (p, t) => {
      if (!hidden(p)) await io.tasks.write(p, t);
    },
    remove: async (p) => {
      if (!hidden(p)) await io.tasks.remove(p);
    },
  };

  return {
    async scan() {
      const s = await io.scan();
      const own = sharedNotes();
      const apart = (n: NoteFile) => inside(noteFolder(n)) || own.has(n.id);
      inShares.clear();
      for (const n of s.notes) if (apart(n)) inShares.add(n.id);
      return {
        notes: s.notes.filter((n) => !apart(n)),
        folders: s.folders.filter((f) => !underneath(f.id)),
      };
    },
    readNotes: (files) => io.readNotes(files),
    // A note of the person's own is never put into a shared folder, whatever its doc says (a stale device, a doc from before the
    // folder was shared): it goes to the top of the vault and the next sync sends the move.
    // And one disk cannot hold two notes with one id (live, or in the trash, where the file name is made of the id). When the person's
    // scope brings an id that is a note in a shared folder here (they took a note out of a share and someone put it back in), the
    // incoming note becomes a new note under a new id: the store sees the old id go and the new one come, and sends a delete and a new
    // doc. The share's note keeps its id, which all members use.
    async saveNote(item: Item, trashed, old) {
      const clash = !old && inShares.has(item.id);
      const id = clash ? deps.newId() : item.id;
      return io.saveNote(
        { ...item, id, folderId: inside(item.folderId) ? null : item.folderId },
        trashed,
        old,
      );
    },
    removeNote: (old) => io.removeNote(old),
    // A folder that goes under a mount, or comes from under one, is not this view's business
    async renameFolder(from, to) {
      if (underneath(from) || inside(to)) return;
      await io.renameFolder(from, to);
      deps.onMoved?.(from, to);
    },
    async saveFolders({ create, remove, ranks }) {
      // The folder order is one file that a save replaces whole: the ranks of the folders this view cannot see must be written back
      const hiddenRanks = (await io.scan()).folders.filter(
        (f) => underneath(f.id) && f.order !== undefined,
      );
      await io.saveFolders({
        create: create.filter((p) => !underneath(p)),
        // never a mounted folder, nor one that holds one: this view thinks it is empty
        remove: remove.filter(
          (p) => !roots().some((r) => within(r, p) || within(p, r)),
        ),
        ranks: [...ranks.filter((r) => !underneath(r.id)), ...hiddenRanks],
      });
    },
    tasks,
    readImage: (n) => io.readImage(n),
    hasImage: (n) => io.hasImage(n),
    writeImage: (n, d) => io.writeImage(n, d),
    readState: () => io.readState(),
    writeState: (t) => io.writeState(t),
    elsewhere: () => inShares,
    links: () =>
      new Map([
        ...mounts()
          .filter(isFolderMount)
          .map((m): [string, string] => [m.root, m.scope]),
        // the folder an accepted note went into: the account's other devices put it there too
        ...mounts()
          .filter(isNoteMount)
          .flatMap((m): [string, string][] =>
            m.place ? [[m.place, m.scope]] : [],
          ),
      ]),
  };
}

/**
 * One shared folder as the share sees it: its notes and folders with paths relative to the root. A folder that is not on the disk
 * is an error, not an empty share. The tasks are hidden and cannot be written: a member's doc of another kind never reaches a file.
 */
export function shareFolderIo(
  io: VaultIo,
  root: () => string,
  state: StateFile,
  newId: () => string,
  /** The ids of the notes that are shares of their own: they stay where they are, and are not this share's. */
  apart: () => ReadonlySet<string> = () => new Set(),
): VaultIo {
  const rel = (p: string | null) => toShare(root(), p);
  const abs = (p: string | null) => fromShare(root(), p);
  /** The notes (live or in the trash) outside the shared folder, as the last scan found them: the person's own. */
  const personal = new Map<string, NoteFile>();

  const toView = (n: NoteFile): NoteFile =>
    n.trashed
      ? { ...n, folderId: rel(n.folderId) }
      : {
          ...n,
          path: n.path.slice(root().length + 1),
          folderId: dirOf(n.path.slice(root().length + 1)),
        };
  const toDisk = (n: NoteFile): NoteFile =>
    n.trashed
      ? { ...n, folderId: abs(n.folderId) }
      : {
          ...n,
          path: joinPath(root(), n.path),
          folderId: abs(dirOf(n.path)),
        };

  return {
    async scan() {
      const s = await io.scan();
      const r = root();
      if (!s.folders.some((f) => f.id === r)) throw new MountMissing(r);
      const own = apart();
      personal.clear();
      for (const n of s.notes)
        if (!within(r, noteFolder(n))) personal.set(n.id, n);
      return {
        notes: s.notes
          .filter((n) => within(r, noteFolder(n)) && !own.has(n.id))
          .map(toView),
        folders: s.folders
          .filter((f) => below(r, f.id))
          .map((f) => ({ ...f, id: f.id.slice(r.length + 1) })),
      };
    },
    async readNotes(files) {
      const texts = await io.readNotes(files.map(toDisk));
      // The text of a trashed note says which folder it will go back to: here that is a folder of the share
      const out = new Map<string, string>();
      for (const [id, text] of texts) {
        const item = parseNoteFile(text);
        out.set(id, serializeItem({ ...item, folderId: rel(item.folderId) }));
      }
      return out;
    },
    async saveNote(item: Item, trashed, old) {
      // One disk cannot hold two notes with one id (live, or in the trash, where the file name is made of the id), and the share's id is the
      // one all members use: when the person's own note has it (they took the note out of the share and someone put it back), the
      // person's copy becomes a new note under a new id first
      const mine = old ? undefined : personal.get(item.id);
      if (mine) {
        const text = (await io.readNotes([mine])).get(mine.id);
        if (text !== undefined)
          await io.saveNote(
            { ...parseNoteFile(text), id: newId() },
            mine.trashed,
            mine,
          );
        personal.delete(item.id);
      }
      const saved = await io.saveNote(
        { ...item, folderId: abs(item.folderId) },
        trashed,
        old && toDisk(old),
      );
      return toView(saved);
    },
    removeNote: (old) => io.removeNote(toDisk(old)),
    renameFolder: (from, to) => io.renameFolder(abs(from), abs(to)),
    async saveFolders({ create, remove, ranks }) {
      // As in the personal view: the order file is replaced whole, so the ranks outside this folder are written back
      const r = root();
      const others = (await io.scan()).folders.filter(
        (f) => !below(r, f.id) && f.order !== undefined,
      );
      await io.saveFolders({
        create: create.map(abs),
        remove: remove.map(abs),
        ranks: [...others, ...ranks.map((e) => ({ ...e, id: abs(e.id) }))],
      });
    },
    tasks: noTasks,
    readImage: (n) => io.readImage(n),
    hasImage: (n) => io.hasImage(n),
    writeImage: (n, d) => io.writeImage(n, d),
    readState: () => state.readState(),
    writeState: (t) => state.writeState(t),
    elsewhere: () => new Set(personal.keys()),
  };
}

/**
 * One shared note as the share sees it: the note with this id, wherever it is on the disk (live or in the trash), as the only note at the
 * top of a share that has no folders and no tasks. It is found by its id, so the person can move it to any folder of theirs and the share
 * follows. A note that arrives for the first time goes into `place()`; one that is here stays where it is whatever its doc says, because
 * where a shared note is on a device is that device's own business. A doc that is not this note (a conflict copy of it that a merge
 * made, or one that someone put into the share) is written as the person's own note, next to this one, and is not part of the share.
 */
export function shareNoteIo(
  io: VaultIo,
  id: string,
  place: () => string | null,
  state: StateFile,
): VaultIo {
  /** The note's file as the last scan found it. */
  let disk: NoteFile | null = null;
  const view = (n: NoteFile): NoteFile => ({
    ...n,
    path: n.trashed ? n.path : fileName(n.path),
    folderId: null,
  });
  return {
    async scan() {
      const notes = (await io.scan()).notes.filter((n) => n.id === id);
      disk = notes.find((n) => !n.trashed) ?? notes[0] ?? null;
      return { notes: disk ? [view(disk)] : [], folders: [] };
    },
    async readNotes(files) {
      const out = new Map<string, string>();
      if (!disk || !files.some((f) => f.id === id)) return out;
      const text = (await io.readNotes([disk])).get(id);
      if (text !== undefined)
        out.set(id, serializeItem({ ...parseNoteFile(text), folderId: null }));
      return out;
    },
    async saveNote(item: Item, trashed) {
      const folderId = disk ? noteFolder(disk) : place();
      if (item.id !== id)
        return view(
          await io.saveNote({ ...item, folderId }, trashed, undefined),
        );
      const saved = await io.saveNote(
        { ...item, folderId },
        trashed,
        disk ?? undefined,
      );
      disk = saved;
      return view(saved);
    },
    async removeNote() {
      if (disk) await io.removeNote(disk);
      disk = null;
    },
    renameFolder: async () => {},
    saveFolders: async () => {},
    tasks: noTasks,
    readImage: (n) => io.readImage(n),
    hasImage: (n) => io.hasImage(n),
    writeImage: (n, d) => io.writeImage(n, d),
    readState: () => state.readState(),
    writeState: (t) => state.writeState(t),
  };
}

/**
 * The store finds the lists to look at in the task index and in what its state already knows, and a share has no index. A new
 * share's state is given its list first, as a doc that is not there yet (revision 0, deleted), so the store reads that file and sends it
 * as a new doc. A member's state has it from the first pull.
 */
export function seedListState(state: SyncState, list: string): void {
  state.docs[list] ??= { kind: "tasklist", rev: 0, hash: "" };
}

/** One shared task list as the share sees it: that list's file and nothing else, no notes, no folders, no index. */
export function shareListIo(
  io: VaultIo,
  vault: string,
  list: string,
  state: StateFile,
): VaultIo {
  const file = listFile(vault, list);
  const tasks: TaskFs = {
    read: async (p) => (p === file ? io.tasks.read(p) : null),
    write: async (p, t) => {
      if (p === file) await io.tasks.write(p, t);
    },
    remove: async (p) => {
      if (p === file) await io.tasks.remove(p);
    },
  };
  const none = async (): Promise<never> => {
    throw new Error("a shared task list has no notes");
  };
  return {
    scan: async () => ({ notes: [], folders: [] }),
    readNotes: async () => new Map(),
    saveNote: none,
    removeNote: none,
    renameFolder: none,
    saveFolders: async () => {},
    tasks,
    readImage: (n) => io.readImage(n),
    hasImage: (n) => io.hasImage(n),
    writeImage: (n, d) => io.writeImage(n, d),
    readState: () => state.readState(),
    writeState: (t) => state.writeState(t),
  };
}
