// src/lib/sync/folderIds.ts
// Stable folder ids for the sync (plan 05 P1). On disk a folder is a directory and its id for the app is its path, so a rename is a
// path that changed under many notes: two devices that rename the same folder differently split its notes. On the wire a folder has
// an id of its own that a rename keeps: a `FolderEntry` is `{ id, name, parent, order? }` and a note's `folderId` is that id.
//
// This device remembers which id stood for which path at the last sync (`SyncState.folders`, a `FolderMap`) and works out what the
// disk says now (`reconcile`): a new directory gets an id; a remembered directory that is gone but whose notes turned up together in
// a new one has been renamed or moved (the id follows); any other is deleted. An empty folder that is renamed cannot be told from one
// that is deleted and made again, and gets a new id, which is what a rename was before. Pure.
//
// An id looks like `f~` and ten or more letters and digits: a folder name may hold all of those, so an old build that meets one
// makes a directory of that name and pushes the same id back (ugly, not lost), and a path a person gave a folder is never mistaken
// for one. Entries and note payloads with a path are the format of before this; they are still read (a path is a folder as it was).
import { validateFolderName } from "../folderName";
import type { FolderEntry } from "./payload";

/** The ids of the folders here and the paths they stood at: the paths of the last sync, brought up to date by `reconcile`. */
export type FolderMap = Record<string, string>;

const FID = /^f~[A-Za-z0-9_-]{8,}$/;
const MAX_FOLDER_DEPTH = 16;

export const isFid = (id: string): boolean => FID.test(id);

/** 53 bits of text (cyrb53): the same text gives the same number on every device. */
function hash53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * The id of a folder that was never given one: made from its path, so two devices that make the same folder (or that both give a
 * vault from before this its ids) agree on it.
 */
export const fidFor = (path: string): string =>
  `f~${hash53(path).toString(36).padStart(10, "0")}`;

const randomFid = (): string =>
  `f~${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

/** An id for the folder at `path`: the one made from the path, or a fresh one when another folder has it (it was renamed away). */
export function freshFid(path: string, map: FolderMap): string {
  let fid = fidFor(path);
  while (fid in map) fid = randomFid();
  return fid;
}

export const dirOf = (path: string): string | null =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null;

const baseOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const depthOf = (path: string): number => path.split("/").length;

export const byDepth = (a: string, b: string): number =>
  depthOf(a) - depthOf(b) || (a < b ? -1 : a > b ? 1 : 0);

/** The id that stands for each path: with two (a folder made twice, apart), the smaller. */
export function ownersOf(map: FolderMap): Map<string, string> {
  const owner = new Map<string, string>();
  for (const [fid, path] of Object.entries(map)) {
    const have = owner.get(path);
    if (have === undefined || fid < have) owner.set(path, fid);
  }
  return owner;
}

/** A live note, for telling a renamed folder from a deleted one: the folder its file sits in now, and the one it sat in at the last sync. */
export interface NoteSite {
  folder: string | null;
  was: string | null | undefined;
}

/**
 * Brings `map` (changed in place) in line with the directories the scan found. `paths` is every directory of the vault, `notes` the live
 * notes. A directory that has an id keeps it; a remembered one that is gone is renamed when more than half of the notes that were in it
 * are now together in a directory that had no id (the folders under it follow it), and deleted otherwise; a directory with no id gets one.
 */
export function reconcile(
  map: FolderMap,
  paths: string[],
  notes: NoteSite[],
): void {
  const live = new Set(paths);
  const owner = new Map<string, string>();
  for (const [path, fid] of ownersOf(map))
    if (live.has(path)) owner.set(path, fid);

  // The ids that stood at a path that is gone, by path (a folder can have more than one id: two devices made it apart)
  const gone = new Map<string, string[]>();
  for (const [fid, path] of Object.entries(map))
    if (!live.has(path)) gone.set(path, [...(gone.get(path) ?? []), fid]);
  const moved: [string, string][] = [];
  for (const [from, fids] of [...gone].sort(([a], [b]) => byDepth(a, b))) {
    let to: string | undefined;
    // A folder above it that was renamed took it along
    for (const [was, now] of moved) {
      if (!from.startsWith(`${was}/`)) continue;
      const there = now + from.slice(was.length);
      if (live.has(there) && !owner.has(there)) {
        to = there;
        break;
      }
    }
    // The notes that were in it turned up together somewhere new
    if (to === undefined) {
      const seen = new Map<string, number>();
      let total = 0;
      for (const n of notes) {
        if (n.was !== from) continue;
        total++;
        if (n.folder !== null && live.has(n.folder) && !owner.has(n.folder))
          seen.set(n.folder, (seen.get(n.folder) ?? 0) + 1);
      }
      const best = [...seen].sort(
        ([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0),
      )[0];
      if (best && best[1] * 2 > total) to = best[0];
    }
    if (to === undefined) for (const fid of fids) delete map[fid];
    else {
      for (const fid of fids) map[fid] = to;
      owner.set(to, [...fids].sort()[0]);
      moved.push([from, to]);
    }
  }

  // The directories that have no id yet, the ones above first
  for (const path of [...live].sort(byDepth)) {
    if (owner.has(path)) continue;
    const fid = freshFid(path, map);
    map[fid] = path;
    owner.set(path, fid);
  }
}

/**
 * The folder list as it is sent: one entry per id (a folder that two devices made apart has two, with the same name, so that a note
 * that points at either finds its folder everywhere), named and under its parent, with the rank the scan found.
 */
export function recordsOf(
  map: FolderMap,
  ranks: ReadonlyMap<string, number>,
): FolderEntry[] {
  const owner = ownersOf(map);
  return Object.entries(map).map(([fid, path]) => {
    const up = dirOf(path);
    const order = ranks.get(path);
    return {
      id: fid,
      name: baseOf(path),
      parent: up === null ? null : (owner.get(up) ?? null),
      ...(order !== undefined ? { order } : {}),
    };
  });
}

/**
 * The paths a folder list from the server asks for, by id (an entry with a name; one without is a path of before ids, see
 * `legacyPath`). Every name is checked as a folder name and the depth is limited, since this text becomes directories; an entry whose
 * parent is not there, loops, or is itself refused is left out with everything under it.
 */
export function pathsOf(entries: FolderEntry[]): Map<string, string> {
  const byId = new Map(
    entries.filter((e) => e.name !== undefined).map((e) => [e.id, e]),
  );
  const out = new Map<string, string>();
  const failed = new Set<string>();
  const resolve = (id: string, chain: string[]): string | null => {
    const done = out.get(id);
    if (done !== undefined) return done;
    const entry = byId.get(id);
    if (
      !entry ||
      failed.has(id) ||
      chain.includes(id) ||
      chain.length >= MAX_FOLDER_DEPTH
    )
      return null;
    const up = entry.parent ?? null;
    const above = up === null ? null : resolve(up, [...chain, id]);
    const name = entry.name ?? "";
    if (
      (up !== null && above === null) ||
      validateFolderName(
        name,
        [],
        undefined,
        above === null ? null : "parent",
      ) !== null
    ) {
      failed.add(id);
      return null;
    }
    const path = above === null ? name : `${above}/${name}`;
    if (depthOf(path) > MAX_FOLDER_DEPTH) {
      failed.add(id);
      return null;
    }
    out.set(id, path);
    return path;
  };
  for (const id of byId.keys()) resolve(id, []);
  return out;
}
