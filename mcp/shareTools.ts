// The shares of a vault, as this device wrote them down (`.graphene/shares/<scope>.json`, src/lib/sync/shares.ts). Read only: who is in a
// share, and inviting or removing people, is on the server and needs the signed-in account, which only the app holds. Sending an invitation
// is also mail to another person, which an assistant should not start on its own.
import { readdir, readFile } from "node:fs/promises";
import { joinPath } from "../src/lib/paths";
import {
  isFolderShare,
  loadShares,
  type ShareDisk,
  type ShareRecord,
  shareKind,
} from "../src/lib/sync/shares";
import { parseSyncState } from "../src/lib/sync/vaultStore";
import { readIndex } from "../src/lib/tasks/taskFiles";
import { nodeTaskFs } from "./taskFsNode";

async function records(vault: string): Promise<ShareRecord[]> {
  const dir = joinPath(vault, ".graphene", "shares");
  const refuse = async (): Promise<never> => {
    throw new Error("Shares are read only here.");
  };
  const disk: ShareDisk = {
    async list() {
      try {
        return (await readdir(dir))
          .filter((f) => f.endsWith(".json"))
          .map((f) => f.slice(0, -".json".length));
      } catch {
        return []; // no shares yet: the folder is not there
      }
    },
    async read(scope) {
      try {
        return await readFile(joinPath(dir, `${scope}.json`), "utf8");
      } catch {
        return null;
      }
    },
    write: refuse,
    remove: refuse,
    makeFolder: refuse,
  };
  return loadShares(disk);
}

/**
 * Whether Graphene keeps this vault in step with the user's other devices: the app has written a sync state for it
 * (`.graphene/sync.json`). It does so while it is open on the vault; nothing syncs while it is closed.
 */
export async function isSynced(vault: string): Promise<boolean> {
  try {
    return (
      parseSyncState(
        await readFile(joinPath(vault, ".graphene", "sync.json"), "utf8"),
      ) !== null
    );
  } catch {
    return false; // no state file: not synced, or not on this device
  }
}

/** The folders (their paths) and the to-do lists (their ids) of the vault that other people share. */
export async function sharedPlaces(vault: string) {
  const all = await records(vault);
  return {
    folders: all.filter(isFolderShare).map((r) => r.root),
    lists: all.flatMap((r) => (r.list === undefined ? [] : [r.list])),
    notes: all.flatMap((r) => (r.note === undefined ? [] : [r.note])),
  };
}

/** Whether `path` is a shared folder or sits inside one. A folder path is compared in lower case, as the vault is on Windows. */
export const insideShare = (path: string, roots: string[]): boolean => {
  const p = path.toLowerCase();
  return roots.some((r) => {
    const root = r.toLowerCase();
    return p === root || p.startsWith(`${root}/`);
  });
};

/** Whether something that goes from one folder to another leaves a share, comes into one, or both: that changes who can read it. */
export const crossesShare = (
  from: string | null,
  to: string | null,
  roots: string[],
): boolean =>
  roots.some(
    (r) =>
      (from !== null && insideShare(from, [r])) !==
      (to !== null && insideShare(to, [r])),
  );

/** Whether a shared folder is this folder or is inside it. Only the app can move or rename one: the share's record names its path. */
export const holdsShare = (path: string, roots: string[]): boolean =>
  roots.some((r) => insideShare(r, [path]));

export async function listShares(vault: string) {
  const all = await records(vault);
  const index = await readIndex(nodeTaskFs, vault);
  const listName = (id: string) =>
    index.lists.find((l) => l.id === id)?.name ?? null;
  return {
    shares: all.map((r) => ({
      kind: shareKind(r) === "list" ? "task_list" : shareKind(r),
      name: r.name,
      ...(isFolderShare(r)
        ? { folder: r.root }
        : r.note !== undefined
          ? { note: r.note }
          : { list: listName(r.list as string) }),
      role: r.role,
      ...(r.from ? { shared_by: r.from } : {}),
    })),
  };
}
