// Folder directories on disk and the folders' order file. The notes' own paths and links are the callers' to follow
// (lib/vault/folderOps, hooks/useFolders). Failure contract: see itemFiles.
import { exists, mkdir, remove, rename } from "@tauri-apps/plugin-fs";
import type { Folder } from "../../types";
import { dirOf, joinPath } from "../paths";
import { writeAtomic } from "./atomicWrite";
import { forgetDirs } from "./itemFiles";
import { FOLDER_ORDER_FILE, folderAbsPath } from "./itemPaths";
import { tauriFs } from "./tauriFs";
import { moveToTrash } from "./trash";
import { requireRoot } from "./vaultRoot";
import { tracked } from "./writeTracking";

/**
 * Saves the folders' order: the ranks of the folders that have one, whole, so a rename or a delete never
 * leaves a stale key behind. With no rank left the file goes away.
 */
export function writeFolderOrder(
  vaultPath: string,
  folders: Folder[],
): Promise<void> {
  return tracked(async () => {
    const ranks = Object.fromEntries(
      folders.flatMap((f) => (f.order === undefined ? [] : [[f.id, f.order]])),
    );
    const path = joinPath(vaultPath, FOLDER_ORDER_FILE);
    if (Object.keys(ranks).length > 0)
      await writeAtomic(tauriFs, path, JSON.stringify(ranks, null, 2));
    else if (await exists(path)) await remove(path);
  });
}

export function createFolderDir(
  vaultPath: string,
  folder: Folder,
): Promise<void> {
  return tracked(async () => {
    await requireRoot(vaultPath);
    await mkdir(folderAbsPath(vaultPath, folder.id), { recursive: true });
  });
}

async function renameDir(
  vaultPath: string,
  oldId: string,
  newId: string,
): Promise<void> {
  const oldAbs = folderAbsPath(vaultPath, oldId);
  forgetDirs(oldAbs);
  await rename(oldAbs, folderAbsPath(vaultPath, newId));
}

export function renameFolderDir(
  vaultPath: string,
  oldId: string,
  newName: string,
): Promise<void> {
  const parent = dirOf(oldId);
  const newId = parent === null ? newName : `${parent}/${newName}`;
  return tracked(() => renameDir(vaultPath, oldId, newId));
}

/**
 * A folder under another parent (`newId` is its new path, the new parent being a folder that exists): the directory moves with
 * every file in it.
 */
export function moveFolderDir(
  vaultPath: string,
  oldId: string,
  newId: string,
): Promise<void> {
  return tracked(() => renameDir(vaultPath, oldId, newId));
}

/**
 * Items are moved out first, so what is left is non-Graphene files: keep them in .trash instead of erasing them. Gives where the
 * directory went (null when there was none), which is what restoreFolderDir needs.
 */
export function deleteFolderDir(
  vaultPath: string,
  folderId: string,
): Promise<string | null> {
  return tracked(async () => {
    const absPath = folderAbsPath(vaultPath, folderId);
    forgetDirs(absPath);
    return (await exists(absPath)) ? moveToTrash(vaultPath, absPath) : null;
  });
}

/**
 * The Undo of deleteFolderDir: the directory comes back from `trashPath` (what deleteFolderDir gave), with whatever else was in
 * it, and every folder in `folderIds` is made if it is still missing (the first is the deleted folder itself). Rejects, with
 * nothing changed, when something already sits where the folder was.
 */
export function restoreFolderDir(
  vaultPath: string,
  folderIds: string[],
  trashPath: string | null,
): Promise<void> {
  return tracked(async () => {
    const root = folderAbsPath(vaultPath, folderIds[0]);
    await requireRoot(vaultPath);
    if (await exists(root)) throw new Error(`"${folderIds[0]}" exists again`);
    if (trashPath !== null && (await exists(trashPath)))
      await rename(trashPath, root);
    for (const id of folderIds)
      await mkdir(folderAbsPath(vaultPath, id), { recursive: true });
  });
}
