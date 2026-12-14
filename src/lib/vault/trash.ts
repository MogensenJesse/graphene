// The trash (<vault>/.trash) and what leaves it: trash, restore, empty, and the images no note links to afterwards. Failure
// contract: see itemFiles.
import {
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
  rename,
} from "@tauri-apps/plugin-fs";
import type { Item } from "../../types";
import { serializeItem } from "../fileFormat";
import { fileName, joinPath } from "../paths";
import { writeAtomic } from "./atomicWrite";
import { ATTACH_DIR, unusedImages } from "./attachments";
import { writeItem } from "./itemFiles";
import { folderAbsPath, itemFileName, itemFilePath } from "./itemPaths";
import { tauriFs } from "./tauriFs";
import { requireRoot } from "./vaultRoot";
import {
  type FileStamp,
  itemFromScan,
  type ScannedNote,
  scanTrash,
  stampOf,
} from "./vaultScan";
import { tracked, writeState } from "./writeTracking";

const TRASH_DIR = ".trash";

function trashFilePath(vaultPath: string, item: Item): string {
  return joinPath(vaultPath, TRASH_DIR, itemFileName(item));
}

/** Move a file or directory into <vault>/.trash. A name clash (two loose notes.txt from different folders) keeps both. Gives where it went. */
export async function moveToTrash(
  vaultPath: string,
  absPath: string,
): Promise<string> {
  const trashDir = joinPath(vaultPath, TRASH_DIR);
  await requireRoot(vaultPath);
  await mkdir(trashDir, { recursive: true });
  // absPath always comes from joinPath, so it uses "/"
  const name = fileName(absPath);
  let dest = joinPath(trashDir, name);
  if (await exists(dest)) dest = joinPath(trashDir, `${Date.now()}-${name}`);
  await rename(absPath, dest);
  return dest;
}

/** A note that is not there is already gone, not a failure. */
export function trashItemFile(vaultPath: string, item: Item): Promise<void> {
  return tracked(async () => {
    const filePath = itemFilePath(vaultPath, item);
    if (await exists(filePath)) await moveToTrash(vaultPath, filePath);
  });
}

/** The trash as the Rust scan lists it: the notes without their text (`unloaded`) and where each one's file is, to read the text when it is needed. */
interface TrashLoad {
  items: Item[];
  files: Map<string, FileStamp>;
}

/**
 * The notes directly in <vault>/.trash, from the Rust `scan_trash` in ONE call: metadata only, so listing a big trash is quick and
 * holds no texts. Loose files and deleted folders stay out of sight, as does a file with no id. Read when the Trash view opens, not
 * at start (only the count is known before: the scan's `trashCount`). A note is read with `readBodies` (from `files`) when it is
 * restored or deleted for good, since Restore writes the text back and a note that is not loaded is never written. Rejects when
 * the trash cannot be listed (not the same as an empty trash).
 */
export async function loadTrash(vaultPath: string): Promise<TrashLoad> {
  let notes: ScannedNote[];
  try {
    notes = await scanTrash(vaultPath);
  } catch (err) {
    // invoke rejects with a string
    throw err instanceof Error ? err : new Error(String(err));
  }
  return {
    items: notes.map((note) => itemFromScan(note)),
    files: new Map(notes.map((note) => [note.id, stampOf(note)])),
  };
}

/** Put a trashed item back. Returns the item as restored: its folder may be gone, then it lands in the vault root. */
export function restoreItemFile(vaultPath: string, item: Item): Promise<Item> {
  return tracked(async () => {
    const folderExists =
      item.folderId === null ||
      (await exists(folderAbsPath(vaultPath, item.folderId)));
    const restored = folderExists ? item : { ...item, folderId: null };
    await writeItem(vaultPath, restored); // write first, so a crash never loses it
    try {
      await remove(trashFilePath(vaultPath, item));
    } catch (err) {
      // Restored all the same; the scan hides a trashed note whose id is live
      console.warn("[storage] could not remove the trash copy:", err);
    }
    return restored;
  });
}

/**
 * Delete the listed items from the trash for good. Loose files and folder leftovers
 * are never listed, so they stay. Every file is tried; rejects if one could not be removed.
 */
export function emptyTrashFiles(
  vaultPath: string,
  items: Item[],
): Promise<void> {
  return tracked(async () => {
    const results = await Promise.allSettled(
      items.map(async (item) => {
        const path = trashFilePath(vaultPath, item);
        if (await exists(path)) await remove(path);
      }),
    );
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
  });
}

/**
 * Writes a note straight into the trash, under the name `trashItemFile` gives a trashed note (sync: a note that is in the trash on
 * another device arrives there, with its newest text). Replaces what is at that name.
 */
export function saveTrashedItem(vaultPath: string, item: Item): Promise<void> {
  return tracked(async () => {
    if (item.unloaded)
      throw new Error(
        `The text of "${item.title}" has not been read yet, so it was not saved`,
      );
    await requireRoot(vaultPath);
    await mkdir(joinPath(vaultPath, TRASH_DIR), { recursive: true });
    await writeAtomic(
      tauriFs,
      trashFilePath(vaultPath, item),
      serializeItem(item),
    );
  });
}

/**
 * The text of every .md in the vault and in .trash, to see which images are still linked. Other dot
 * folders are not part of the vault. Unlike the scan, this throws on anything it cannot read: not
 * knowing what is linked must end in deleting nothing. ponytail: links from non-.md files are not seen.
 */
async function readAllNotesText(
  vaultPath: string,
  dir: string,
): Promise<string> {
  const parts: string[] = [];
  for (const entry of await readDir(dir)) {
    if (!entry.name) continue;
    const absPath = joinPath(dir, entry.name);
    if (entry.isDirectory) {
      const skip = entry.name.startsWith(".")
        ? entry.name !== TRASH_DIR
        : dir === vaultPath && entry.name.toLowerCase() === ATTACH_DIR;
      if (!skip) parts.push(await readAllNotesText(vaultPath, absPath));
    } else if (entry.isFile && entry.name.toLowerCase().endsWith(".md")) {
      parts.push(await readTextFile(absPath));
    }
  }
  return parts.join("\n");
}

/**
 * Deletes the images in <vault>/attachments that no note links to any more. Meant to run right after
 * the trash is emptied, when the notes that used them are gone. A failure or a save of ours during the
 * scan means nothing is deleted; the next empty trash tries again. `only` (file names) narrows it to those pictures: what one note
 * left behind when it was deleted for good, so a vault of other loose files loses none of them.
 */
export async function sweepUnusedImages(
  vaultPath: string,
  only?: readonly string[],
): Promise<void> {
  const dir = joinPath(vaultPath, ATTACH_DIR);
  try {
    if (!(await exists(dir))) return;
    const wanted = only && new Set(only.map((n) => n.toLowerCase()));
    const files = (await readDir(dir))
      .filter((e) => e.isFile && e.name)
      .map((e) => e.name)
      .filter((name) => !wanted || wanted.has(name.toLowerCase()));
    if (files.length === 0) return;
    const before = writeState();
    if (before.pending) return;
    const unused = unusedImages(
      files,
      await readAllNotesText(vaultPath, vaultPath),
    );
    const after = writeState();
    if (after.pending || after.seq !== before.seq) return;
    await Promise.allSettled(unused.map((name) => remove(joinPath(dir, name))));
  } catch (err) {
    console.warn("[storage] sweepUnusedImages failed:", err);
  }
}
