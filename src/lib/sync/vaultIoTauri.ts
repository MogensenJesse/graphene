// The app's disk side of the vault store: the note and folder writes are the ones the editor uses (lib/vault/itemFiles, so they queue with
// the app's own writes and a scan is not trusted while one runs), the tasks go through the task file layer, and the sync state and
// the images are plain files.
import {
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  remove,
  rename,
  writeFile,
} from "@tauri-apps/plugin-fs";
import type { Folder, Item } from "../../types";
import { serializeItem } from "../fileFormat";
import { fileName, joinPath, nameKey, relativePath } from "../paths";
import { tauriTaskFs } from "../tasks/taskFsTauri";
import { sleep } from "../utils";
import { writeAtomic } from "../vault/atomicWrite";
import { ATTACH_DIR } from "../vault/attachments";
import {
  createFolderDir,
  deleteFolderDir,
  moveFolderDir,
  writeFolderOrder,
} from "../vault/folderDirs";
import { loadVault, removeNoteFile, saveItem } from "../vault/itemFiles";
import { itemFileName, itemFilePath } from "../vault/itemPaths";
import { tauriFs } from "../vault/tauriFs";
import { loadTrash, saveTrashedItem } from "../vault/trash";
import { requireRoot } from "../vault/vaultRoot";
import { readBodies } from "../vault/vaultScan";
import { writeState } from "../vault/writeTracking";
import { fromBase64, toBase64 } from "./base64";
import type { ShareDisk } from "./shares";
import type { NoteFile, VaultIo } from "./vaultStore";

/**
 * The folder a sync takes away has nothing left in it (the folder list drops only an empty one), so its copy in the trash would stay
 * as an empty directory for good. Only an empty one goes; anything in it keeps it, and a failure leaves it (it is harmless).
 */
async function dropIfEmpty(trashed: string | null): Promise<void> {
  if (!trashed) return;
  try {
    if ((await readDir(trashed)).length === 0) await remove(trashed);
  } catch (err) {
    console.warn("an empty folder was left in the trash", err);
  }
}

const STATE_DIR = ".graphene";
const STATE_FILE = "sync.json";
const SHARES_DIR = "shares"; // under STATE_DIR: one file per share (shares.ts)
const TRASH = ".trash"; // where lib/vault/trash keeps trashed notes
const IMAGE_NAME = /^[\w-]{1,64}\.\w{1,8}$/;

const asFolder = (f: { id: string; order?: number }): Folder => ({
  id: f.id,
  name: fileName(f.id),
  parentId: null,
  createdAt: "",
  ...(f.order !== undefined ? { order: f.order } : {}),
});

export function vaultIoTauri(vault: string): VaultIo {
  const imagePath = (name: string) => joinPath(vault, ATTACH_DIR, name);
  const statePath = joinPath(vault, STATE_DIR, STATE_FILE);
  // The scan has each note's title and dates; the read gives only the text under the frontmatter. The engine wants the whole file.
  let meta = new Map<string, Item>();

  return {
    async scan() {
      // A scan that overlapped one of the app's own writes can catch a file mid-rename: look again
      for (let attempt = 0; attempt < 4; attempt++) {
        const before = writeState();
        const live = await loadVault(vault);
        const trash = await loadTrash(vault);
        const after = writeState();
        if (before.pending || after.pending || before.seq !== after.seq) {
          await sleep(300);
          continue;
        }
        const notes: NoteFile[] = [];
        meta = new Map(
          [...trash.items, ...live.items].map((item) => [item.id, item]),
        );
        for (const item of live.items) {
          const f = live.files.get(item.id);
          if (f)
            notes.push({
              id: item.id,
              title: item.title,
              folderId: item.folderId,
              path: f.path,
              mtimeMs: f.mtimeMs,
              size: f.size,
              trashed: false,
            });
        }
        const liveIds = new Set(notes.map((n) => n.id));
        for (const item of trash.items) {
          const f = trash.files.get(item.id);
          // the scan hides a trashed note whose id is live; so do we
          if (f && !liveIds.has(item.id))
            notes.push({
              id: item.id,
              title: item.title,
              folderId: item.folderId,
              path: f.path,
              mtimeMs: f.mtimeMs,
              size: f.size,
              trashed: true,
            });
        }
        return {
          notes,
          folders: live.folders.map((f) => ({
            id: f.id,
            ...(f.order !== undefined ? { order: f.order } : {}),
          })),
        };
      }
      throw new Error("The vault is busy being written to; syncing again soon");
    },

    async readNotes(files) {
      const { bodies } = await readBodies(
        vault,
        files.map((f) => f.id),
        new Map(
          files.map((f) => [
            f.id,
            { path: f.path, mtimeMs: f.mtimeMs, size: f.size },
          ]),
        ),
      );
      const texts = new Map<string, string>();
      for (const [id, body] of bodies) {
        const item = meta.get(id);
        if (item) texts.set(id, serializeItem({ ...item, body }));
      }
      return texts;
    },

    async saveNote(item, trashed, old) {
      if (trashed) await saveTrashedItem(vault, item);
      else await saveItem(vault, item);
      const path = trashed
        ? joinPath(vault, TRASH, itemFileName(item))
        : itemFilePath(vault, item);
      // A note that moved (title, folder, in or out of the trash) leaves its old file behind otherwise. Paths that differ only in
      // case are one file on Windows, and on a Mac those that differ only in Unicode form too: never remove that.
      if (old && nameKey(joinPath(vault, old.path)) !== nameKey(path))
        await removeNoteFile(vault, old.path);
      return {
        id: item.id,
        title: item.title,
        folderId: item.folderId,
        path: relativePath(vault, path),
        mtimeMs: 0,
        size: 0,
        trashed,
      };
    },

    removeNote: (old) => removeNoteFile(vault, old.path),

    renameFolder: (from, to) => moveFolderDir(vault, from, to),

    async saveFolders({ create, remove: drop, ranks }) {
      for (const id of create) await createFolderDir(vault, asFolder({ id }));
      for (const id of drop)
        await dropIfEmpty(await deleteFolderDir(vault, id));
      await writeFolderOrder(vault, ranks.map(asFolder));
    },

    tasks: tauriTaskFs,

    async readImage(name) {
      if (!IMAGE_NAME.test(name)) return null;
      try {
        return toBase64(await readFile(imagePath(name)));
      } catch {
        return null;
      }
    },
    async hasImage(name) {
      return IMAGE_NAME.test(name) && (await exists(imagePath(name)));
    },
    async writeImage(name, base64) {
      if (!IMAGE_NAME.test(name)) return;
      await requireRoot(vault);
      await mkdir(joinPath(vault, ATTACH_DIR), { recursive: true });
      const tmp = `${imagePath(name)}.tmp`;
      await writeFile(tmp, fromBase64(base64));
      await rename(tmp, imagePath(name)); // a picture is never half there under its name
    },

    async readState() {
      try {
        return await readTextFile(statePath);
      } catch {
        if (await exists(statePath))
          throw new Error("the sync state cannot be read");
        return null;
      }
    },
    async writeState(text) {
      await requireRoot(vault);
      await mkdir(joinPath(vault, STATE_DIR), { recursive: true });
      await writeAtomic(tauriFs, statePath, text);
    },
  };
}

/** The files that say which folders and task lists of the vault are shares on this device (shares.ts). */
export function shareDiskTauri(vault: string): ShareDisk {
  const dir = joinPath(vault, STATE_DIR, SHARES_DIR);
  const file = (scope: string) => joinPath(dir, `${scope}.json`);
  return {
    async list() {
      try {
        return (await readDir(dir))
          .filter((e) => e.isFile && e.name.endsWith(".json"))
          .map((e) => e.name.slice(0, -".json".length));
      } catch {
        return []; // no folder yet: no share
      }
    },
    async read(scope) {
      try {
        return await readTextFile(file(scope));
      } catch {
        if (await exists(file(scope)))
          throw new Error("a share's file cannot be read");
        return null;
      }
    },
    async write(scope, text) {
      await requireRoot(vault);
      await mkdir(dir, { recursive: true });
      await writeAtomic(tauriFs, file(scope), text);
    },
    async remove(scope) {
      try {
        await remove(file(scope));
      } catch {
        // already gone
      }
    },
    makeFolder: (path) => createFolderDir(vault, asFolder({ id: path })),
  };
}

/** Stops a vault syncing on this device: the state goes, the notes stay. */
export async function clearSyncState(vault: string): Promise<void> {
  try {
    await remove(joinPath(vault, STATE_DIR, STATE_FILE));
  } catch {
    // already gone
  }
}
