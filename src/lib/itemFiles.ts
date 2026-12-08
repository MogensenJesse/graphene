// Failure contract (this file, lib/trash and lib/folderDirs): every function that writes for the user REJECTS when the write did not
// happen, and never reports it itself: the hooks know the title and offer Retry (lib/reportError). A thing already as wanted is no
// failure (trashing a file that is not there).
// Best-effort steps only console.warn: removing the old file after replaceItemFile, the trash copy after a restore, sweepUnusedImages,
// a trashed file that cannot be read when the trash is listed.
// A write never makes the vault's own folder (lib/vaultRoot): whatever is about to `mkdir` calls requireRoot first, and rejects.
// Loading: loadVault lists the vault through the Rust scan (lib/vaultScan) WITHOUT note texts (`unloaded`; hooks/useBodies reads them).
// An unloaded note is never written: writeItem rejects it, so no path can replace a file with an empty note. rescanVault reads only
// the files that changed. The trash is loaded by loadTrash when the Trash view opens.
import {
  exists,
  mkdir,
  remove,
  rename,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import type { Folder, Item } from "../types";
import { type AtomicFs, writeAtomic } from "./atomicWrite";
import { serializeItem } from "./fileFormat";
import { itemFileName, itemFilePath } from "./itemPaths";
import { changedNotes } from "./mergeScan";
import { joinPath } from "./paths";
import { perfMark } from "./perf";
import { requireRoot, rootLost, rootSeen } from "./vaultRoot";
import {
  type FileStamp,
  foldersFromScan,
  itemFromScan,
  readBodies,
  type ScannedNote,
  scanVault,
  stampOf,
} from "./vaultScan";
import { tracked } from "./writeTracking";

// A note is replaced whole through a temp file (see lib/atomicWrite), whatever writes it
export const tauriFs: AtomicFs = { writeText: writeTextFile, rename, remove };

// The folders a save has made sure of, so the next save into one skips the `mkdir` call (a trip to Rust on every autosave).
// Absolute paths, so two vaults never share an entry. A folder renamed or deleted here drops its entry and those under it,
// a write that fails drops its folder's, and every scan forgets them all: something outside the app may have removed a
// folder, and the first save into it makes it again.
const madeDirs = new Set<string>();

export function forgetDirs(under?: string): void {
  for (const dir of madeDirs)
    if (under === undefined || dir === under || dir.startsWith(`${under}/`))
      madeDirs.delete(dir);
}

/**
 * The one note write: not tracked, so the tracked functions can share it. It refuses a note whose text has not been read
 * (`unloaded`): its body is "" and writing it would replace the file with an empty note. Every write of a note comes through here.
 */
export async function writeItem(vaultPath: string, item: Item): Promise<void> {
  if (item.unloaded)
    throw new Error(
      `The text of "${item.title}" has not been read yet, so it was not saved`,
    );
  await requireRoot(vaultPath); // never makes the vault folder itself: below it a missing folder is made, as before
  const dir =
    item.folderId !== null ? joinPath(vaultPath, item.folderId) : vaultPath;
  if (item.folderId !== null && !madeDirs.has(dir)) {
    await mkdir(dir, { recursive: true });
    madeDirs.add(dir);
  }
  try {
    await writeAtomic(
      tauriFs,
      itemFilePath(vaultPath, item),
      serializeItem(item),
    );
  } catch (err) {
    // the folder may be what is wrong (the vault's too): look again next time
    madeDirs.delete(dir);
    rootLost(vaultPath);
    await requireRoot(vaultPath); // the vault folder itself is what is gone: say so, not the system's error
    throw err;
  }
}

export function saveItem(vaultPath: string, item: Item): Promise<void> {
  return tracked(() => writeItem(vaultPath, item));
}

/**
 * Save `updated`; if its file path differs from `old` (title or folder changed), remove the old file after.
 * The new file comes first, so a failed write leaves the old note as it was. If the old file then cannot be
 * removed the save still stands, and both files exist (the same id twice) until something removes the old one.
 */
export function replaceItemFile(
  vaultPath: string,
  old: Item,
  updated: Item,
): Promise<void> {
  return tracked(async () => {
    await writeItem(vaultPath, updated);
    // Paths that differ only in case are one file on Windows and macOS (a folder renamed "Work" to "work"): never remove that
    if (
      itemFilePath(vaultPath, old).toLowerCase() ===
      itemFilePath(vaultPath, updated).toLowerCase()
    )
      return;
    try {
      await deleteItemFile(vaultPath, old);
    } catch (err) {
      console.warn("[storage] could not remove the old note file:", err);
    }
  });
}

/** Hard remove, for the stale file left behind by a rename (not tracked: it runs inside replaceItemFile). A user delete goes through trashItemFile. */
async function deleteItemFile(vaultPath: string, item: Item): Promise<void> {
  const filePath = itemFilePath(vaultPath, item);
  if (await exists(filePath)) await remove(filePath);
}

/** A note that is not there is nothing to move, not a failure. */
export function moveItemFile(
  vaultPath: string,
  item: Item,
  newFolderId: string | null,
): Promise<void> {
  return tracked(async () => {
    const oldPath = itemFilePath(vaultPath, item);
    const newDir =
      newFolderId !== null ? joinPath(vaultPath, newFolderId) : vaultPath;

    await requireRoot(vaultPath);
    if (newFolderId !== null) await mkdir(newDir, { recursive: true });

    const newPath = joinPath(newDir, itemFileName(item));
    if (oldPath !== newPath && (await exists(oldPath)))
      await rename(oldPath, newPath);
  });
}

/**
 * Removes one note file, in the vault or in the trash, by its path inside the vault as the scan gives it (sync: the file a note had
 * before it moved or was deleted elsewhere). Only a `.md` file inside the vault; one that is not there is already gone.
 */
export function removeNoteFile(
  vaultPath: string,
  relPath: string,
): Promise<void> {
  if (
    !relPath.toLowerCase().endsWith(".md") ||
    relPath.startsWith("/") ||
    /(^|[\\/])\.\.([\\/]|$)/.test(relPath)
  )
    return Promise.reject(
      new Error(`not a note file inside the vault: ${relPath}`),
    );
  return tracked(async () => {
    const path = joinPath(vaultPath, relPath);
    if (await exists(path)) await remove(path);
  });
}

/** What the scan found, ready for the first paint: every note listed, no text read, no trash read. */
export interface VaultLoad {
  /** Every note without its text (`unloaded`); useBodies reads the texts afterwards. */
  items: Item[];
  folders: Folder[];
  /** `.md` files in .trash, counted and not read (loadTrash lists them when the Trash view opens). */
  trashCount: number;
  /** The file each note was found in, by id: to read its text and to see later what changed. */
  files: Map<string, FileStamp>;
}

/**
 * The Rust scan of a vault, and the one place that knows its folder is there: a scan that lists it marks it as seen (a write may
 * then make folders below it), one that fails forgets it (the next write looks again, see lib/vaultRoot). A vault was opened, came
 * back or was rescanned, so its folders are looked at again too.
 */
async function scanRoot(vaultPath: string) {
  forgetDirs();
  try {
    const scan = await scanVault(vaultPath);
    rootSeen(vaultPath);
    return scan;
  } catch (err) {
    rootLost(vaultPath);
    // invoke rejects with a string
    throw err instanceof Error ? err : new Error(String(err));
  }
}

/**
 * Lists the vault in one call to the Rust scan. A vault folder that cannot be read rejects: it must not look like an empty vault
 * (the lists would be emptied and the next save would create the folder again), and the caller shows VaultUnavailable.
 */
export async function loadVault(vaultPath: string): Promise<VaultLoad> {
  const scan = await scanRoot(vaultPath);
  perfMark("scan-done");
  return {
    items: scan.notes.map((note) => itemFromScan(note)),
    folders: foldersFromScan(scan.folders),
    trashCount: scan.trashCount,
    files: new Map(scan.notes.map((note) => [note.id, stampOf(note)])),
  };
}

/** A rescan: the whole scan, and the text of just the notes that are new or whose file is not what `known` saw. */
interface Rescan {
  notes: ScannedNote[];
  folders: Folder[];
  /** The ids whose text was asked for, and the text of those that could be read (a failed read is tried again next time). */
  read: Set<string>;
  bodies: Map<string, string>;
}

/** `known`: the files seen by the last scan; `inMemory`: the ids of the notes on screen. Rejects like loadVault. */
export async function rescanVault(
  vaultPath: string,
  known: ReadonlyMap<string, FileStamp>,
  inMemory: ReadonlySet<string>,
): Promise<Rescan> {
  const scan = await scanRoot(vaultPath); // outside edits may have removed a folder
  const changed = changedNotes(scan.notes, known, inMemory);
  const { bodies, errors } = await readBodies(
    vaultPath,
    changed.map((note) => note.id),
    new Map(changed.map((note) => [note.id, stampOf(note)])),
  );
  if (errors.size > 0)
    console.warn("[storage] could not read changed notes:", [...errors]);
  return {
    notes: scan.notes,
    folders: foldersFromScan(scan.folders),
    read: new Set(changed.map((note) => note.id)),
    bodies,
  };
}
