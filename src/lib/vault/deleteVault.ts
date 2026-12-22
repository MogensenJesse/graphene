// Deleting a vault on a computer. Its folder is the person's own and can hold more than Graphene's files (a code project, notes of another
// app, papers), so only what Graphene keeps there is deleted: the notes the app shows, their pictures, the tasks, the trash and the app's
// own files. The folder itself goes when nothing else is in it.
import { readDir, remove } from "@tauri-apps/plugin-fs";
import { joinPath } from "../paths";
import { TASKS_DIR } from "../tasks/taskFiles";
import { ATTACH_DIR, isOwnImage } from "./attachments";
import { FOLDER_ORDER_FILE, TRASH_DIR } from "./itemPaths";
import { scanVault } from "./vaultScan";

const OWN_ENTRIES = new Set([
  ".graphene",
  TASKS_DIR,
  TRASH_DIR,
  FOLDER_ORDER_FILE,
]);
// What the system leaves in a folder by itself
const JUNK = new Set([".DS_Store", "desktop.ini", "Thumbs.db"]);

/**
 * Deletes a vault's files, for good. "erased": the folder went too. "kept": the folder holds other files, which are all still there.
 * Rejects when the folder cannot be read (nothing is deleted then) or a file cannot be deleted.
 */
export async function deleteVaultFolder(
  vaultPath: string,
): Promise<"erased" | "kept"> {
  const notes = new Set((await scanVault(vaultPath)).notes.map((n) => n.path));
  const files: string[] = [];
  const dirs: string[] = []; // the inner ones first
  let others = false;
  const walk = async (dir: string) => {
    for (const entry of await readDir(joinPath(vaultPath, dir))) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (
        notes.has(path) ||
        JUNK.has(entry.name) ||
        (dir === "" && OWN_ENTRIES.has(entry.name)) ||
        (dir.toLowerCase() === ATTACH_DIR && isOwnImage(entry.name))
      )
        files.push(path);
      else if (
        entry.isDirectory &&
        !entry.isSymlink &&
        !entry.name.startsWith(".")
      ) {
        await walk(path);
        dirs.push(path);
      } else others = true;
    }
  };
  await walk("");
  if (!others) {
    await remove(vaultPath, { recursive: true });
    return "erased";
  }
  await Promise.all(
    files.map((f) =>
      remove(joinPath(vaultPath, f), { recursive: OWN_ENTRIES.has(f) }),
    ),
  );
  // Not recursive: a folder that holds something else refuses, and stays
  for (const d of dirs) await remove(joinPath(vaultPath, d)).catch(() => {});
  return "kept";
}
