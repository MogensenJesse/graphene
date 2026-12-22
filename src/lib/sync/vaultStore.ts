// The vault on this device as the sync engine sees it (a `LocalStore`): notes (live and in the trash), the folder list and the task
// files are docs. The disk work is behind `VaultIo` (vaultIoTauri.ts for the app, a map in the tests), so what is decided here is
// testable: which files to read again (by their stamp), what counts as changed or gone, and what a payload from the server may do
// to the vault (it is untrusted text: ids and folder names are checked before they become file names).
import type { Item } from "../../types";
import { parseNoteFile } from "../fileFormat";
import { dirOf, joinPath } from "../paths";
import {
  changeIndex,
  changeTasks,
  dropTasks,
  TASKS_DIR,
  type TaskFs,
} from "../tasks/taskFiles";
import {
  DEFAULT_LIST_ID,
  parseIndex,
  parseTasks,
  SAFE_ID,
  serializeIndex,
  serializeTasks,
} from "../tasks/taskStore";
import { isSafeFolderPath } from "../vault/folderName";
import {
  byDepth,
  type FolderMap,
  isFid,
  ownersOf,
  pathsOf,
  reconcile,
  recordsOf,
} from "./folderIds";
import {
  cleanNotePayload,
  type FolderEntry,
  foldersJson,
  imagesOf,
  itemToPayload,
  normalizePayload,
  parseFolders,
  parseNotePayload,
  payloadToItem,
} from "./payload";
import type {
  DocKind,
  DocState,
  LocalDoc,
  LocalStore,
  SyncState,
} from "./types";

/** A note's file, live or in the trash, as a scan lists it. `path` is inside the vault. */
export interface NoteFile {
  id: string;
  title: string;
  folderId: string | null;
  path: string;
  mtimeMs: number;
  size: number;
  trashed: boolean;
}

export interface VaultIo {
  /** Every note, live and trashed, without texts, and the folders. Rejects when the vault cannot be listed. */
  scan(): Promise<{ notes: NoteFile[]; folders: FolderEntry[] }>;
  /** The texts of these notes by id; one that cannot be read is left out. */
  readNotes(files: NoteFile[]): Promise<Map<string, string>>;
  /** Writes the note (in the trash or not) and removes `old`'s file when it is another one. Gives the new file. */
  saveNote(
    item: Item,
    trashed: boolean,
    old: NoteFile | undefined,
  ): Promise<NoteFile>;
  removeNote(old: NoteFile): Promise<void>;
  /** Renames or moves a directory, with everything in it, to a path whose parent exists. */
  renameFolder(from: string, to: string): Promise<void>;
  saveFolders(change: {
    create: string[];
    remove: string[];
    ranks: FolderEntry[];
  }): Promise<void>;
  tasks: TaskFs;
  readImage(name: string): Promise<string | null>;
  hasImage(name: string): Promise<boolean>;
  writeImage(name: string, base64: string): Promise<void>;
  readState(): Promise<string | null>;
  writeState(text: string): Promise<void>;
  /**
   * The ids of the notes that are on the disk but that this view does not show, because they are in another view (a shared folder, see
   * partition.ts). They are not in this scope any more, but they are not a wiped vault either: the guard below does not count them.
   */
  elsewhere?(): ReadonlySet<string>;
  /** The folders of this view that are a share on this device (path and scope): their entries in the folder list say so (`FolderEntry.share`). */
  links?(): ReadonlyMap<string, string>;
}

/** The ids of the docs that are not notes: there is one folder list and one task index. */
const FOLDERS_ID = "folders";
const INDEX_ID = "index";

/** A folder path from the server that is safe to make: every part is a name the app itself would allow. Otherwise the root. */
export function safeFolder(id: string | null): string | null {
  return id !== null && isSafeFolderPath(id) ? id : null;
}

/** Notes gone since the last sync that are this many and this share of the known ones look like a wiped or unplugged vault, not deletes. */
const WIPE_MIN = 10;
const WIPE_SHARE = 0.9;

export class VaultLooksWiped extends Error {
  constructor(count: number) {
    super(
      `${count} notes are not in the vault any more. Nothing was synced, so the notes on your other devices are safe. Check the vault's folder and try again.`,
    );
  }
}

/** The file is there but cannot be read now. It stops the run: taking it for a note that was deleted here would delete it everywhere. */
export class NoteUnreadable extends Error {
  constructor(note: NoteFile) {
    super(
      `"${note.title || note.path}" cannot be read right now, so syncing stopped there. It goes on once the file can be opened.`,
    );
  }
}

const noteStampKey = (n: NoteFile) =>
  `${n.path}|${n.mtimeMs}|${n.size}|${n.trashed ? 1 : 0}`;

/** The directory a note's file was in at the last sync, from the stamp it was left with (`path|mtime|size|trashed`); undefined when not known. */
const sitOf = (stamp: string | undefined): string | null | undefined =>
  stamp === undefined
    ? undefined
    : dirOf(stamp.split("|").slice(0, -3).join("|"));

const tasksPath = (vault: string, name: string) =>
  joinPath(vault, TASKS_DIR, `${name}.json`);

/**
 * `state` is the sync state of this run (the one the engine gets): the store keeps the folder ids in it (`state.folders`, see
 * folderIds.ts) and the notes that wait for a folder (`state.limbo`), so they are saved with it. Without one the store keeps its own,
 * which `changes` swaps for the engine's.
 */
export function createVaultStore(
  vault: string,
  io: VaultIo,
  given?: SyncState,
): LocalStore {
  let st: SyncState = given ?? { scope: "", cursor: 0, docs: {} };
  let cache: Map<string, NoteFile> | null = null;
  let folders: FolderEntry[] = [];
  /** The id that stands for each directory path now. */
  let owner = new Map<string, string>();
  const idMap = (): FolderMap => {
    st.folders ??= {};
    return st.folders;
  };

  async function scan() {
    const s = await io.scan();
    cache = new Map(s.notes.map((n) => [n.id, n]));
    folders = s.folders;
    reconcile(
      idMap(),
      s.folders.map((f) => f.id),
      s.notes
        .filter((n) => !n.trashed)
        .map((n) => ({
          folder: dirOf(n.path),
          was: sitOf(st.docs[n.id]?.stamp),
        })),
    );
    owner = ownersOf(idMap());
    // A note that waits for its folder and was put somewhere (or was deleted) by hand does not wait any more
    for (const id of Object.keys(st.limbo ?? {})) {
      const n = cache.get(id);
      if ((!n || n.trashed || dirOf(n.path) !== null) && st.limbo)
        delete st.limbo[id];
    }
    return s;
  }
  async function notes() {
    if (!cache) await scan();
    return cache as Map<string, NoteFile>;
  }

  /** What the other devices call a folder: its id, or its path when it has none (only a note of a folder that is not on disk). */
  const wire = (path: string | null): string | null =>
    path === null ? null : (owner.get(path) ?? path);

  /** The folders as they are sent: one entry per directory, with the ranks the scan found (`also` is what was just written). */
  function folderList(also: FolderEntry[] = []): FolderEntry[] {
    const ranks = new Map<string, number>();
    for (const f of [...folders, ...also])
      if (f.order !== undefined) ranks.set(f.id, f.order);
    // What the list said last (a share this device has not set up is still a share), and what this device has set up itself
    const links: Record<string, string> = { ...(st.links ?? {}) };
    for (const [path, scope] of io.links?.() ?? []) {
      const fid = owner.get(path);
      if (fid !== undefined) links[fid] = scope;
    }
    return recordsOf(idMap(), ranks, links);
  }

  function notePayload(n: NoteFile, text: string): string {
    const item = parseNoteFile(text);
    // A live note is in the folder its file is in; a trashed one remembers where it was
    const at = n.trashed ? item.folderId : dirOf(n.path);
    const waits = !n.trashed && at === null ? st.limbo?.[n.id] : undefined;
    return itemToPayload(
      { ...item, id: n.id, folderId: waits ?? wire(at) },
      n.trashed,
    );
  }

  /** Puts the notes that waited for a folder into it, now that the folder is here. */
  async function settleLimbo() {
    const waiting = st.limbo;
    if (!waiting) return;
    for (const [id, fid] of Object.entries(waiting)) {
      const n = cache?.get(id);
      const path = idMap()[fid];
      if (!n || n.trashed || dirOf(n.path) !== null) delete waiting[id];
      else if (path !== undefined) {
        const text = (await io.readNotes([n])).get(id);
        if (text === undefined) continue;
        const item = { ...parseNoteFile(text), id, folderId: path };
        cache?.set(id, await io.saveNote(item, false, n));
        delete waiting[id];
      }
    }
  }

  async function readTaskDoc(name: string): Promise<string | null> {
    const text = await io.tasks.read(tasksPath(vault, name));
    return text === null
      ? null
      : normalizePayload(name === INDEX_ID ? "taskindex" : "tasklist", text);
  }

  /**
   * A folder list from another device: the directories here are made, renamed, merged and removed to match it. Null when the payload
   * is not a list.
   */
  async function applyFolderList(payload: string): Promise<string | null> {
    let wanted: FolderEntry[];
    try {
      wanted = parseFolders(payload).filter((f) => safeFolder(f.id) === f.id);
    } catch {
      return null;
    }
    const all = await notes();
    const ids = idMap();
    // The folders asked for, by id and path; an entry with no name is no folder
    const named = pathsOf(wanted);
    const want: { fid: string; path: string; order?: number }[] = [];
    for (const e of wanted) {
      const order = e.order !== undefined ? { order: e.order } : {};
      const path = named.get(e.id);
      if (path !== undefined) want.push({ fid: e.id, path, ...order });
    }
    want.sort((a, b) => byDepth(a.path, b.path));

    let live = new Set(folders.map((f) => f.id));
    const create: string[] = [];
    const merged: string[] = [];
    for (const w of want) {
      const was = ids[w.fid];
      if (was === w.path) continue;
      if (was !== undefined && live.has(was)) {
        if (live.has(w.path)) {
          // Another folder is at the name it was given: they are one folder now. The notes of this one go into that one, and
          // this directory goes when nothing is left in it (the folders under it have entries of their own)
          const moving = [...all.values()].filter(
            (n) => !n.trashed && dirOf(n.path) === was,
          );
          const texts = await io.readNotes(moving);
          for (const n of moving) {
            const text = texts.get(n.id);
            if (text === undefined) continue;
            const item = {
              ...parseNoteFile(text),
              id: n.id,
              folderId: w.path,
            };
            all.set(n.id, await io.saveNote(item, false, n));
          }
          ids[w.fid] = w.path;
          merged.push(was);
          continue;
        }
        // Renamed or moved on another device: the directory follows, with everything in it
        await io.renameFolder(was, w.path);
        const under = (p: string) => p === was || p.startsWith(`${was}/`);
        const after = (p: string) => w.path + p.slice(was.length);
        for (const [fid, p] of Object.entries(ids))
          if (under(p)) ids[fid] = after(p);
        live = new Set([...live].map((p) => (under(p) ? after(p) : p)));
      } else {
        if (!live.has(w.path)) {
          create.push(w.path);
          live.add(w.path);
        }
        ids[w.fid] = w.path;
      }
    }

    // A folder the list no longer has goes only when nothing is left in it
    const kept = new Set(want.map((w) => w.fid));
    const wantedPath = (p: string) => want.some((w) => w.path === p);
    const hasNotes = (p: string) =>
      [...all.values()].some((n) => {
        const d = n.trashed ? null : dirOf(n.path);
        return d !== null && (d === p || d.startsWith(`${p}/`));
      });
    const inUse = (p: string) =>
      hasNotes(p) || want.some((w) => w.path.startsWith(`${p}/`));
    const remove: string[] = [];
    for (const [fid, p] of Object.entries(ids)) {
      if (kept.has(fid) || !live.has(p) || wantedPath(p) || inUse(p)) continue;
      remove.push(p);
      delete ids[fid];
    }

    for (const p of merged)
      if (!inUse(p) && !remove.includes(p)) remove.push(p);

    const ranks = want.map((w) => ({
      id: w.path,
      ...(w.order !== undefined ? { order: w.order } : {}),
    }));
    await io.saveFolders({ create, remove, ranks });
    const links = Object.fromEntries(
      wanted.flatMap((e) =>
        e.share !== undefined && named.has(e.id) ? [[e.id, e.share]] : [],
      ),
    );
    if (Object.keys(links).length > 0) st.links = links;
    else delete st.links;
    // What the disk is now: the new directories get their ids, and the notes that waited for a folder go into it
    await scan();
    await settleLimbo();
    // It comes back as it was received, less what this device cannot make: a folder it keeps that the list dropped (it holds
    // notes) is then a change of this device's, and goes back up
    return foldersJson(wanted.filter((e) => named.has(e.id)));
  }

  return {
    async changes(state, hash) {
      if (state !== st) {
        // The engine's state is the one that is saved: it takes what this store worked out before it had it
        state.folders ??= st.folders;
        state.limbo ??= st.limbo;
        state.links ??= st.links;
        st = state;
      }
      const s = await scan();
      const changed: LocalDoc[] = [];
      const gone: { id: string; kind: DocKind }[] = [];
      const known = (id: string): DocState | undefined => state.docs[id];

      // Notes: a file whose stamp is the one seen at the last sync is not read again
      const stale = s.notes.filter((n) => {
        const d = known(n.id);
        return !d || d.hash === "" || d.stamp !== noteStampKey(n);
      });
      const texts = await io.readNotes(stale);
      for (const n of stale) {
        const text = texts.get(n.id);
        if (text === undefined) continue; // not readable right now: left as it was, never taken for a delete
        const payload = notePayload(n, text);
        const d = known(n.id);
        if (d && d.hash !== "" && (await hash(payload)) === d.hash)
          d.stamp = noteStampKey(n);
        else changed.push({ id: n.id, kind: "note", payload });
      }
      const present = new Set(s.notes.map((n) => n.id));
      const knownNotes = Object.entries(state.docs).filter(
        ([, d]) => d.kind === "note" && d.hash !== "",
      );
      const goneNotes = knownNotes.filter(([id]) => !present.has(id));
      // A note that moved to another view is gone from this scope (and sent as a delete) but still on the disk: not a sign of a wipe
      const elsewhere = io.elsewhere?.();
      const lost = elsewhere
        ? goneNotes.filter(([id]) => !elsewhere.has(id)).length
        : goneNotes.length;
      if (lost >= WIPE_MIN && lost >= knownNotes.length * WIPE_SHARE)
        throw new VaultLooksWiped(lost);
      for (const [id] of goneNotes) gone.push({ id, kind: "note" });

      // The folder list: one doc, there once the vault has a folder, and first, so that a note that goes into a new folder never reaches
      // the server before it
      if (s.folders.length > 0 || known(FOLDERS_ID)) {
        const payload = foldersJson(folderList());
        if ((await hash(payload)) !== known(FOLDERS_ID)?.hash)
          changed.unshift({ id: FOLDERS_ID, kind: "folders", payload });
      }

      // The tasks: the index, and the file of every list it names or the state knows. The default list is always one: until a
      // second list or a group is made there is no index file, and its tasks would not sync
      const indexText = await readTaskDoc(INDEX_ID);
      const listIds = new Set([
        DEFAULT_LIST_ID,
        ...Object.entries(state.docs)
          .filter(([, d]) => d.kind === "tasklist")
          .map(([id]) => id),
      ]);
      if (indexText !== null) {
        if ((await hash(indexText)) !== known(INDEX_ID)?.hash)
          changed.push({ id: INDEX_ID, kind: "taskindex", payload: indexText });
        try {
          for (const l of parseIndex(JSON.parse(indexText)).lists)
            listIds.add(l.id);
        } catch {}
      }
      for (const id of listIds) {
        if (!SAFE_ID.test(id) || id === INDEX_ID) continue;
        const payload = await readTaskDoc(id);
        const d = known(id);
        if (payload === null) {
          if (d && d.hash !== "") gone.push({ id, kind: "tasklist" });
        } else if ((await hash(payload)) !== d?.hash)
          changed.push({ id, kind: "tasklist", payload });
      }
      return { changed, gone };
    },

    async read(id, kind) {
      if (kind === "note") {
        const n = (await notes()).get(id);
        if (!n) return null;
        const text = (await io.readNotes([n])).get(id);
        if (text === undefined) throw new NoteUnreadable(n);
        return { id, kind, payload: notePayload(n, text) };
      }
      if (kind === "folders") {
        await notes();
        return folders.length > 0
          ? { id, kind, payload: foldersJson(folderList()) }
          : null;
      }
      if (kind === "meta") return null; // a share's sign is not a file of this device
      const payload = await readTaskDoc(kind === "taskindex" ? INDEX_ID : id);
      return payload === null ? null : { id, kind, payload };
    },

    async write(doc) {
      const skip = (why: string) => {
        console.warn(`[sync] did not write ${doc.kind} "${doc.id}": ${why}`);
        return doc.payload;
      };
      switch (doc.kind) {
        case "note": {
          const p = parseNotePayload(doc.payload);
          if (!p || !SAFE_ID.test(doc.id)) return skip("not a note");
          const all = await notes();
          // Where it goes: a folder id is the directory that stands for it here; a path is that folder (a trashed note remembers the
          // folder it was in, even one that is gone from the disk); a folder id this device does not know yet (the list that has it
          // comes later) puts it at the root, to wait there
          let at: string | null;
          let waits: string | undefined;
          if (p.folderId === null) at = null;
          else if (isFid(p.folderId)) {
            at = idMap()[p.folderId] ?? null;
            if (at === null && !p.trashed) waits = p.folderId;
          } else at = safeFolder(p.folderId);
          const { item, trashed } = payloadToItem(
            doc.id,
            cleanNotePayload({ ...p, folderId: at }),
          );
          const saved = await io.saveNote(item, trashed, all.get(doc.id));
          all.set(doc.id, saved);
          if (waits !== undefined) {
            st.limbo ??= {};
            st.limbo[doc.id] = waits;
          } else if (st.limbo) delete st.limbo[doc.id];
          // What it reads back as, which the engine takes for what the server has: a path comes back as it came, an id as the id
          const back = isFid(p.folderId ?? "")
            ? (waits ?? wire(item.folderId))
            : item.folderId;
          return normalizePayload(
            "note",
            itemToPayload({ ...item, folderId: back }, trashed),
          );
        }
        case "tasklist": {
          if (!SAFE_ID.test(doc.id) || doc.id === INDEX_ID)
            return skip("not a list id");
          try {
            const tasks = parseTasks(JSON.parse(doc.payload));
            await changeTasks(io.tasks, vault, doc.id, () => tasks);
            return serializeTasks(tasks);
          } catch (err) {
            if (err instanceof SyntaxError) return skip("not JSON");
            throw err;
          }
        }
        case "taskindex": {
          try {
            const index = parseIndex(JSON.parse(doc.payload));
            await changeIndex(io.tasks, vault, () => index);
            return serializeIndex(index);
          } catch (err) {
            if (err instanceof SyntaxError) return skip("not JSON");
            throw err;
          }
        }
        case "folders":
          return (await applyFolderList(doc.payload)) ?? skip("not JSON");
        case "meta":
          return normalizePayload("meta", doc.payload);
      }
    },

    async remove(id, kind) {
      if (kind === "note") {
        const n = (await notes()).get(id);
        if (!n) return;
        await io.removeNote(n);
        (await notes()).delete(id);
      } else if (kind === "tasklist" && SAFE_ID.test(id) && id !== INDEX_ID)
        await dropTasks(io.tasks, vault, id);
      // the folder list and the task index are never deleted by the other side
    },

    normalize: normalizePayload,
    imagesIn: imagesOf,
    readImage: (name) => io.readImage(name),
    hasImage: (name) => io.hasImage(name),
    writeImage: (name, data) => io.writeImage(name, data),

    async save(state) {
      await io.writeState(JSON.stringify({ version: 1, ...state }, null, 1));
    },
  };
}

/** A sync state from its text, or null when it is not one. */
export function parseSyncState(text: string): SyncState | null {
  try {
    const v = JSON.parse(text) as Partial<SyncState> | null;
    if (typeof v !== "object" || v === null) return null;
    if (
      typeof v.scope !== "string" ||
      typeof v.cursor !== "number" ||
      typeof v.docs !== "object" ||
      v.docs === null
    )
      return null;
    const strings = (x: unknown): Record<string, string> | undefined =>
      typeof x === "object" && x !== null && !Array.isArray(x)
        ? Object.fromEntries(
            Object.entries(x).filter(([, p]) => typeof p === "string"),
          )
        : undefined;
    const folders = strings(v.folders);
    const limbo = strings(v.limbo);
    const links = strings(v.links);
    return {
      scope: v.scope,
      cursor: v.cursor,
      docs: v.docs,
      ...(folders ? { folders } : {}),
      ...(limbo ? { limbo } : {}),
      ...(links && Object.keys(links).length > 0 ? { links } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * The saved sync state of a vault, or null when there is none (or it is not a state). Rejects when it is there but cannot be read: a
 * vault that syncs must not be taken for one that does not (it would get a second vault on the server).
 */
export async function loadSyncState(io: VaultIo): Promise<SyncState | null> {
  const text = await io.readState();
  return text === null ? null : parseSyncState(text);
}
