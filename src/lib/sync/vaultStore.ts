// src/lib/sync/vaultStore.ts
// The vault on this device as the sync engine sees it (a `LocalStore`): notes (live and in the trash), the folder list and the task
// files are docs. The disk work is behind `VaultIo` (vaultIoTauri.ts for the app, a map in the tests), so what is decided here is
// testable: which files to read again (by their stamp), what counts as changed or gone, and what a payload from the server may do
// to the vault (it is untrusted text: ids and folder names are checked before they become file names).
import type { Item } from "../../types";
import { parseNoteFile } from "../fileFormat";
import { validateFolderName } from "../folderName";
import { joinPath } from "../paths";
import {
  changeIndex,
  changeTasks,
  dropTasks,
  TASKS_DIR,
  type TaskFs,
} from "../taskFiles";
import {
  DEFAULT_LIST_ID,
  parseIndex,
  parseTasks,
  serializeIndex,
  serializeTasks,
} from "../taskStore";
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
}

/** The ids of the docs that are not notes: there is one folder list and one task index. */
export const FOLDERS_ID = "folders";
export const INDEX_ID = "index";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FOLDER_DEPTH = 16;

/** A folder path from the server that is safe to make: every part is a name the app itself would allow. Otherwise the root. */
export function safeFolder(id: string | null): string | null {
  if (id === null) return null;
  const parts = id.split("/");
  if (parts.length > MAX_FOLDER_DEPTH) return null;
  const ok = parts.every(
    (part, i) =>
      validateFolderName(part, [], undefined, i === 0 ? null : "parent") ===
      null,
  );
  return ok ? id : null;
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

const stampOf = (n: NoteFile) =>
  `${n.path}|${n.mtimeMs}|${n.size}|${n.trashed ? 1 : 0}`;

function notePayload(n: NoteFile, text: string): string {
  const item = parseNoteFile(text);
  return itemToPayload(
    { ...item, id: n.id, ...(n.trashed ? {} : { folderId: n.folderId }) },
    n.trashed,
  );
}

const tasksPath = (vault: string, name: string) =>
  joinPath(vault, TASKS_DIR, `${name}.json`);

export function createVaultStore(vault: string, io: VaultIo): LocalStore {
  let cache: Map<string, NoteFile> | null = null;
  let folders: FolderEntry[] = [];

  async function scan() {
    const s = await io.scan();
    cache = new Map(s.notes.map((n) => [n.id, n]));
    folders = s.folders;
    return s;
  }
  async function notes() {
    if (!cache) await scan();
    return cache as Map<string, NoteFile>;
  }

  async function readTaskDoc(name: string): Promise<string | null> {
    const text = await io.tasks.read(tasksPath(vault, name));
    return text === null
      ? null
      : normalizePayload(name === INDEX_ID ? "taskindex" : "tasklist", text);
  }

  return {
    async changes(state, hash) {
      const s = await scan();
      const changed: LocalDoc[] = [];
      const gone: { id: string; kind: DocKind }[] = [];
      const known = (id: string): DocState | undefined => state.docs[id];

      // Notes: a file whose stamp is the one seen at the last sync is not read again
      const stale = s.notes.filter((n) => {
        const d = known(n.id);
        return !d || d.hash === "" || d.stamp !== stampOf(n);
      });
      const texts = await io.readNotes(stale);
      for (const n of stale) {
        const text = texts.get(n.id);
        if (text === undefined) continue; // not readable right now: left as it was, never taken for a delete
        const payload = notePayload(n, text);
        const d = known(n.id);
        if (d && d.hash !== "" && (await hash(payload)) === d.hash)
          d.stamp = stampOf(n);
        else changed.push({ id: n.id, kind: "note", payload });
      }
      const present = new Set(s.notes.map((n) => n.id));
      const knownNotes = Object.entries(state.docs).filter(
        ([, d]) => d.kind === "note" && d.hash !== "",
      );
      const goneNotes = knownNotes.filter(([id]) => !present.has(id));
      if (
        goneNotes.length >= WIPE_MIN &&
        goneNotes.length >= knownNotes.length * WIPE_SHARE
      )
        throw new VaultLooksWiped(goneNotes.length);
      for (const [id] of goneNotes) gone.push({ id, kind: "note" });

      // The folder list: one doc, there once the vault has a folder
      if (s.folders.length > 0 || known(FOLDERS_ID)) {
        const payload = foldersJson(s.folders);
        if ((await hash(payload)) !== known(FOLDERS_ID)?.hash)
          changed.push({ id: FOLDERS_ID, kind: "folders", payload });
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
        return text === undefined
          ? null
          : { id, kind, payload: notePayload(n, text) };
      }
      if (kind === "folders") {
        await notes();
        return folders.length > 0
          ? { id, kind, payload: foldersJson(folders) }
          : null;
      }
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
          const { item, trashed } = payloadToItem(
            doc.id,
            cleanNotePayload({ ...p, folderId: safeFolder(p.folderId) }),
          );
          const old = (await notes()).get(doc.id);
          const saved = await io.saveNote(item, trashed, old);
          (await notes()).set(doc.id, saved);
          return normalizePayload("note", itemToPayload(item, trashed));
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
        case "folders": {
          let wanted: FolderEntry[];
          try {
            wanted = parseFolders(doc.payload).filter(
              (f) => safeFolder(f.id) === f.id,
            );
          } catch {
            return skip("not JSON");
          }
          await notes();
          const keep = new Set(wanted.map((f) => f.id));
          const hasNotes = (id: string) =>
            [...(cache?.values() ?? [])].some(
              (n) =>
                !n.trashed &&
                n.folderId !== null &&
                (n.folderId === id || n.folderId.startsWith(`${id}/`)),
            );
          const inUse = (id: string) =>
            hasNotes(id) || wanted.some((f) => f.id.startsWith(`${id}/`));
          const have = new Set(folders.map((f) => f.id));
          await io.saveFolders({
            create: wanted.filter((f) => !have.has(f.id)).map((f) => f.id),
            // a folder the list no longer has goes only when nothing is left in it
            remove: folders
              .filter((f) => !keep.has(f.id) && !inUse(f.id))
              .map((f) => f.id),
            ranks: wanted,
          });
          folders = wanted;
          return foldersJson(wanted);
        }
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

/** The saved sync state of a vault, or null when there is none (or it is not a state). */
export async function loadSyncState(io: VaultIo): Promise<SyncState | null> {
  try {
    const text = await io.readState();
    if (text === null) return null;
    const v = JSON.parse(text) as Partial<SyncState>;
    if (
      typeof v.scope !== "string" ||
      typeof v.cursor !== "number" ||
      typeof v.docs !== "object" ||
      v.docs === null
    )
      return null;
    return { scope: v.scope, cursor: v.cursor, docs: v.docs };
  } catch {
    return null;
  }
}
