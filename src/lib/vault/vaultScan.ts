// The Rust startup path (src-tauri/src/vault_scan.rs): one call lists a vault (metadata only), another reads note bodies in batches.
//
// scanVault(vaultPath) -> ScanResult, in ONE IPC call; the same rules as mcp/vault.ts, both tested against fixtures/vault: dot entries and
// the root `attachments` folder (any case) are skipped, only `.md` files count, a file with no id is no note, symlinks are not followed,
// an unreadable file or folder is skipped, and two files with one id give one note (the last file, at the place of the first).
//   - It REJECTS (with a string, not an Error) when the root cannot be read or is not an allowed vault folder, so a missing folder never
//     looks like an empty vault.
//   - Order: depth first, each folder's entries sorted by lower-case NFC name, then by name; `notes` and `folders` each keep it. A repeated
//     id resolves by it; nothing else may depend on it.
//   - Names keep the spelling the disk gives (a folder made in Finder is NFD, and its id is too, so its path still opens), but are
//     COMPARED NFC-normalised: a folder's rank in .folder-order.json is found under any NFC-equal key (its own spelling first).
//   - `notes[i].path` is relative to the vault with "/" (the file's own name, not necessarily `slug-id.md`). `folderId` is the folder
//     the file sits in, or the frontmatter's for a root note (which may name a folder that does not exist).
//   - `createdAt`/`updatedAt` are null when the file has no such line; `order` and `extra` are there only when the file has them.
//     `kind` is itemKind of the body, so the sidebar icon is right before any body is read.
//   - `mtimeMs` and `size` are the file's at scan time, for the rescan that reads only what changed.
//   - `folders` carry their rank from .folder-order.json. `trashCount` counts the `.md` files directly in `.trash` without parsing
//     them, so it can be above what the trash view lists.
//
// readNotes(paths) -> one entry per path, in the order asked: { text } is the body as parseNoteFile(raw).body gives it, or { error } for
// that path alone. The call rejects only if the command cannot run. Run one batch at a time (a few hundred notes); each is parallel in Rust.
//
// scanTrash(vaultPath) -> the notes directly in `<vault>/.trash`, in ONE call, with the same rules for that one folder, but a note's
// `folderId` is the one its frontmatter remembers, its `path` is `.trash/<name>`, and a dot name counts. No `.trash` gives [].
//
// SECURITY: these commands bypass the fs plugin's capability scope, and the webview renders user Markdown, so Rust checks every path
// against the fs scope: absolute, free of "..", inside an allowed vault folder once links are resolved; readNotes reads only `.md` files.
import { invoke } from "@tauri-apps/api/core";
import type { Folder, Item, ItemKind } from "../../types";
import { joinPath } from "../paths";

export interface ScannedNote {
  id: string;
  title: string;
  folderId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  order?: number;
  extra?: string[];
  kind: ItemKind;
  path: string;
  mtimeMs: number;
  size: number;
}

export interface ScannedFolder {
  id: string;
  name: string;
  parentId: string | null;
  order?: number;
}

export interface ScanResult {
  notes: ScannedNote[];
  folders: ScannedFolder[];
  trashCount: number;
}

export type NoteRead = { text: string } | { error: string };
type ReadNotesResult = NoteRead[];

export function scanVault(vaultPath: string): Promise<ScanResult> {
  return invoke<ScanResult>("scan_vault", { path: vaultPath });
}

export function readNotes(paths: string[]): Promise<ReadNotesResult> {
  return invoke<ReadNotesResult>("read_notes", { paths });
}

export function scanTrash(vaultPath: string): Promise<ScannedNote[]> {
  return invoke<ScannedNote[]>("scan_trash", { path: vaultPath });
}

/**
 * An Item from the scan. Without `body` it is `unloaded` (body "", the scan's kind): the text comes later through readBodies
 * and nothing may write the note before it has. With `body` it is a whole note. A date the file lacks is now, as parseNoteFile does.
 */
export function itemFromScan(note: ScannedNote, body?: string): Item {
  const now = new Date().toISOString();
  return {
    id: note.id,
    title: note.title,
    folderId: note.folderId,
    createdAt: note.createdAt ?? now,
    updatedAt: note.updatedAt ?? now,
    ...(note.order === undefined ? {} : { order: note.order }),
    ...(note.extra ? { extra: note.extra } : {}),
    body: body ?? "",
    ...(body === undefined ? { unloaded: { kind: note.kind } } : {}),
  };
}

/** Where a note's file was and what it looked like at the scan: a later scan reads the note again only when this changed. */
export interface FileStamp {
  path: string;
  mtimeMs: number;
  size: number;
}

export const stampOf = ({ path, mtimeMs, size }: ScannedNote): FileStamp => ({
  path,
  mtimeMs,
  size,
});

/** Notes per readNotes call in the background load: a few hundred is a few MB, small enough to parse between two frames, and at most about 20 state updates for a big vault. */
export function batchSize(total: number): number {
  return Math.min(2000, Math.max(300, Math.ceil(total / 20)));
}

/**
 * The text of the notes `ids` (files known from `stamps`), `batch` per readNotes call, one call after the other. `bodies` has the
 * notes that were read, `errors` the rest, by id, with the reason. Never rejects: a note whose file is not known, one that could not
 * be read and a failed call all end up in `errors`.
 */
export async function readBodies(
  vaultPath: string,
  ids: string[],
  stamps: ReadonlyMap<string, FileStamp>,
  batch = 500,
): Promise<{ bodies: Map<string, string>; errors: Map<string, string> }> {
  const bodies = new Map<string, string>();
  const errors = new Map<string, string>();
  const files = ids.flatMap((id) => {
    const stamp = stamps.get(id);
    if (stamp) return [{ id, path: joinPath(vaultPath, stamp.path) }];
    errors.set(id, "the file of the note is not known");
    return [];
  });
  for (let at = 0; at < files.length; at += batch) {
    const chunk = files.slice(at, at + batch);
    try {
      const reads = await readNotes(chunk.map((f) => f.path));
      chunk.forEach(({ id }, i) => {
        const read = reads[i];
        if (read && "text" in read) bodies.set(id, read.text);
        else errors.set(id, read ? read.error : "no answer");
      });
    } catch (err) {
      for (const { id } of chunk) errors.set(id, String(err));
    }
  }
  return { bodies, errors };
}

/** The Folders of a scan: foldersFromDirs gave each the time of the scan as createdAt, and so does this. */
export function foldersFromScan(folders: ScannedFolder[]): Folder[] {
  const now = new Date().toISOString();
  return folders.map((folder) => ({ ...folder, createdAt: now }));
}
