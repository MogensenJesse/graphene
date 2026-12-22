// What the MCP server can do with a vault. Plain async functions, so the tests (and anything else) can call them without
// the protocol. Note format, kinds and search all come from the app's own pure modules in src/lib.
import { mkdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { nanoid } from "nanoid";
import { dirOf, fileName, joinPath } from "../src/lib/paths";
import { searchItems } from "../src/lib/search";
import { cleanTitle } from "../src/lib/tasks/taskStore";
import { compareNames, itemKind } from "../src/lib/utils";
import { writeAtomic } from "../src/lib/vault/atomicWrite";
import { relinkAttachments } from "../src/lib/vault/attachments";
import { isSafeFolderPath } from "../src/lib/vault/folderName";
import { moveProblem, reId } from "../src/lib/vault/folderOps";
import { FOLDER_ORDER_FILE, itemFilePath } from "../src/lib/vault/itemPaths";
import type { Folder, Item } from "../src/types";
import { checkIds, rankFirst } from "./ranking";
import {
  crossesShare,
  holdsShare,
  insideShare,
  sharedPlaces,
} from "./shareTools";
import {
  nodeFs,
  readNoteById,
  renameFile,
  type StampedNote,
  scanVault,
  updateNoteAt,
  writeNote,
} from "./vault";

const summary = (item: Item) => ({
  id: item.id,
  title: item.title || "Untitled",
  folder: item.folderId,
  kind: itemKind(item),
  updated: item.updatedAt,
});

/** The note with this id, read now, with the stamp a write checks (vault.ts: ChangedError). */
export async function findNote(
  vault: string,
  id: string,
): Promise<StampedNote> {
  const note = await readNoteById(vault, id);
  if (!note)
    throw new Error(`No note with id "${id}". Use search_notes to find one.`);
  return note;
}

/**
 * A folder path the model gave, checked the way the app checks a folder name (lib/vault/folderName): names joined by "/", nothing
 * absolute, no dot names (so no ".."), no characters or device names Windows refuses, and not the vault's attachments folder.
 */
export function folderPath(input: string | undefined): string | null {
  const path = joinPath(input ?? "");
  if (!path) return null;
  if (!isSafeFolderPath(path))
    throw new Error(
      `"${input}" is not a usable folder path. Use folder names separated by "/", like "Prompts/Agents".`,
    );
  return path;
}

// ── Read ──────────────────────────────────────────────────────────────────────

export async function listFolders(vault: string) {
  const { notes, folders } = await scanVault(vault);
  const shared = (await sharedPlaces(vault)).folders;
  const count = (path: string | null) =>
    notes.filter((n) => n.item.folderId === path).length;
  return {
    notesWithoutFolder: count(null),
    folders: folders.sort(compareNames).map((path) => ({
      path,
      notes: count(path),
      // Other people can read and write these notes: private text does not belong in them
      ...(insideShare(path, shared) ? { shared: true } : {}),
    })),
  };
}

export async function searchNotes(
  vault: string,
  { query = "", limit = 20 }: { query?: string; limit?: number },
) {
  const { notes } = await scanVault(vault);
  return searchItems(
    notes.map((n) => n.item),
    query,
    limit,
  ).map(({ item, snippet }) => ({
    ...summary(item),
    ...(snippet
      ? { snippet: snippet.before + snippet.match + snippet.after }
      : {}),
  }));
}

export async function readNote(vault: string, { id }: { id: string }) {
  const { item } = await findNote(vault, id);
  return {
    ...summary(item),
    created: item.createdAt,
    body: item.body,
  };
}

// ── Write ─────────────────────────────────────────────────────────────────────

export async function createNote(
  vault: string,
  {
    title,
    body = "",
    folder,
  }: { title: string; body?: string; folder?: string },
) {
  const now = new Date().toISOString();
  const item: Item = {
    id: nanoid(),
    // The frontmatter is one line per field, so a title is one line too
    title: cleanTitle(title),
    folderId: folderPath(folder),
    body,
    createdAt: now,
    updatedAt: now,
  };
  if (!item.title) throw new Error("A note needs a title.");
  await writeNote(vault, itemFilePath(vault, item), item);
  return summary(item);
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Makes a folder (and the ones above it) in the vault. An empty folder is a real folder in the app. */
export async function createFolder(vault: string, { path }: { path: string }) {
  const folder = folderPath(path);
  if (!folder) throw new Error("A folder needs a path.");
  const { folders } = await scanVault(vault);
  if (folders.some((f) => sameName(f, folder)))
    throw new Error(`There is a folder called "${folder}" already.`);
  await mkdir(joinPath(vault, folder), { recursive: true });
  return { path: folder };
}

/**
 * A folder's rank follows it to its new path, and so do those of the folders inside it. `dropOwn`: the folder has no place in its new
 * parent's order yet (the app drops it too); what is under it keeps its ranks.
 */
async function moveFolderRanks(
  vault: string,
  from: string,
  to: string,
  dropOwn = false,
) {
  const file = joinPath(vault, FOLDER_ORDER_FILE);
  let ranks: unknown;
  try {
    ranks = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return; // no order, or not readable: the app treats that as no order too
  }
  if (ranks === null || typeof ranks !== "object") return;
  const moved = Object.entries(ranks)
    .filter(([key]) => !(dropOwn && key === from))
    .map(([key, rank]) => [
      key === from || key.startsWith(`${from}/`)
        ? to + key.slice(from.length)
        : key,
      rank,
    ]);
  await writeFile(file, JSON.stringify(Object.fromEntries(moved), null, 2));
}

/**
 * Gives a folder a new name, keeping it where it is. The notes inside (and in the folders inside it) come along: a
 * note's folder is the folder it sits in. ponytail: the folderId line in those notes' frontmatter keeps the old name
 * until they are next saved; the app reads the folder from the path, so nothing shows it.
 */
export async function renameFolder(
  vault: string,
  { path, name }: { path: string; name: string },
) {
  const from = folderPath(path);
  const { folders } = await scanVault(vault);
  const current = folders.find((f) => from !== null && sameName(f, from));
  if (!from || !current)
    throw new Error(`There is no folder "${path}". Use list_folders.`);
  if (/[\\/]/.test(name))
    throw new Error(
      `"${name}" is a name, not a path: it cannot contain "/". Use move_note to change where notes live.`,
    );
  const slash = current.lastIndexOf("/");
  const to = folderPath(
    slash < 0 ? name : `${current.slice(0, slash)}/${name}`,
  );
  if (!to) throw new Error("A folder needs a name.");
  if (holdsShare(current, (await sharedPlaces(vault)).folders))
    throw new Error(
      `"${current}" is shared with other people, or holds a folder that is: rename it in Graphene.`,
    );
  // A change of case only (Prompts to prompts) is the same folder on Windows: allowed; any other clash is not
  if (!sameName(to, current) && folders.some((f) => sameName(f, to)))
    throw new Error(`There is a folder called "${to}" already.`);
  await renameFile(joinPath(vault, current), joinPath(vault, to));
  await moveFolderRanks(vault, current, to);
  return { path: to };
}

/** Moves a note to a folder (made if it is missing), or out of every folder when folder is empty or null. */
export async function moveNote(
  vault: string,
  { id, folder }: { id: string; folder?: string | null },
) {
  const { item, path, stamp } = await findNote(vault, id);
  const folderId = folderPath(folder ?? undefined);
  const stays = folderId === item.folderId;
  const shared = await sharedPlaces(vault);
  // A note that is shared by itself keeps its share wherever it is
  if (
    !shared.notes.includes(item.id) &&
    crossesShare(item.folderId, folderId, shared.folders)
  )
    throw new Error(
      `Moving "${item.title || "Untitled"}" there changes who can read it (a folder it leaves or goes into is shared with other people): move it in Graphene.`,
    );
  const moved: Item = {
    ...item,
    folderId,
    // As in the app: an image link counts the "../" up to the vault root, and a rank belonged to the old folder
    body: relinkAttachments(item.body, item.folderId, folderId),
    ...(stays ? {} : { order: undefined }),
  };
  const target = itemFilePath(vault, moved);
  // Rewrite in place first (the frontmatter remembers the folder), then rename: never a second copy, and a folder that
  // differs only in case is the same file on Windows, which a write-new-then-delete-old would have erased
  await writeNote(vault, path, moved, stamp);
  if (target !== path) {
    await mkdir(dirname(target), { recursive: true });
    await renameFile(path, target);
  }
  return summary(moved);
}

// ── Delete ────────────────────────────────────────────────────────────────────
// What an assistant may take away is what the user can get back or loses nothing by: a note goes to the trash (Graphene's Trash view
// restores it), a folder only when it is empty. Whatever other people share is for the user to delete in Graphene.

const TRASH = ".trash"; // where the app keeps trashed notes (lib/vault/trash.ts)

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Takes a note into the vault's trash, as the app's Delete does: the file keeps its name, and a clash keeps both. */
export async function deleteNote(vault: string, { id }: { id: string }) {
  const { item, path } = await findNote(vault, id);
  const shared = await sharedPlaces(vault);
  if (
    (item.folderId !== null && insideShare(item.folderId, shared.folders)) ||
    shared.notes.includes(item.id)
  )
    throw new Error(
      `"${item.title || "Untitled"}" is shared with other people: delete it in Graphene.`,
    );
  const dir = joinPath(vault, TRASH);
  await mkdir(dir, { recursive: true });
  let to = joinPath(dir, fileName(path));
  if (await exists(to)) to = joinPath(dir, `${Date.now()}-${fileName(path)}`);
  await renameFile(path, to);
  return { ...summary(item), trashed: true };
}

/** Removes an empty folder: no note in it, no folder inside it. Not one that other people share. */
export async function deleteFolder(vault: string, { path }: { path: string }) {
  const given = folderPath(path);
  const { notes, folders } = await scanVault(vault);
  const folder = folders.find((f) => given !== null && sameName(f, given));
  if (!given || !folder)
    throw new Error(`There is no folder "${path}". Use list_folders.`);
  if (insideShare(folder, (await sharedPlaces(vault)).folders))
    throw new Error(
      `"${folder}" is shared with other people: delete it in Graphene.`,
    );
  const inside = (p: string | null) =>
    p !== null &&
    (sameName(p, folder) ||
      p.toLowerCase().startsWith(`${folder.toLowerCase()}/`));
  const held = notes.filter((n) => inside(n.item.folderId)).length;
  if (held > 0)
    throw new Error(
      `"${folder}" still holds ${held} note${held === 1 ? "" : "s"}. Move them with move_note, or delete them with delete_note, first.`,
    );
  if (folders.some((f) => f !== folder && inside(f)))
    throw new Error(`"${folder}" has folders inside it: delete those first.`);
  try {
    await rmdir(joinPath(vault, folder)); // fails, as it should, on anything left in it
  } catch {
    throw new Error(`"${folder}" has something in it that is not a note.`);
  }
  return { deleted: folder };
}

export async function appendToNote(
  vault: string,
  { id, text }: { id: string; text: string },
) {
  const { item, path, stamp } = await findNote(vault, id);
  const gap = item.body === "" || item.body.endsWith("\n") ? "" : "\n";
  const updated = {
    ...item,
    body: item.body + gap + text,
    updatedAt: new Date().toISOString(),
  };
  await writeNote(vault, path, updated, stamp);
  return { id, title: item.title, updated: updated.updatedAt };
}

/** Replaces text inside a note. Fails rather than guesses when the text is missing or could be in several places. */
export async function editNote(
  vault: string,
  {
    id,
    old_text,
    new_text,
    replace_all = false,
  }: { id: string; old_text: string; new_text: string; replace_all?: boolean },
) {
  const { item, path, stamp } = await findNote(vault, id);
  // Notes are read with "\n" line ends (parseNoteFile), so text a model copied with "\r\n" has to match too
  const find = old_text.replace(/\r\n/g, "\n");
  if (!find)
    throw new Error(
      "old_text must not be empty. To add text at the end of a note, use append_to_note.",
    );
  const parts = item.body.split(find);
  const found = parts.length - 1;
  if (found === 0)
    throw new Error(
      "old_text was not found in the note. Use read_note and copy the text exactly.",
    );
  if (found > 1 && !replace_all)
    throw new Error(
      `old_text appears ${found} times. Include more of the text around it to make it unique, or set replace_all.`,
    );
  // split/join, not String.replace, so a "$&" in new_text stays as typed
  const body = parts.join(new_text.replace(/\r\n/g, "\n"));
  const changed = body !== item.body;
  const updatedAt = changed ? new Date().toISOString() : item.updatedAt;
  if (changed)
    await writeNote(vault, path, { ...item, body, updatedAt }, stamp);
  return { id, title: item.title, replaced: found, updated: updatedAt };
}

/** Gives a note a new title. The file is named after its title (itemFilePath), so it is renamed too. */
export async function renameNote(
  vault: string,
  { id, title }: { id: string; title: string },
) {
  const { item, path, stamp } = await findNote(vault, id);
  const clean = cleanTitle(title);
  if (!clean) throw new Error("A note needs a title.");
  if (clean === item.title) return summary(item);
  const renamed: Item = {
    ...item,
    title: clean,
    updatedAt: new Date().toISOString(),
  };
  const target = itemFilePath(vault, renamed);
  // In place first, then the rename of the file: never a second copy (see moveNote)
  await writeNote(vault, path, renamed, stamp);
  if (target !== path) await renameFile(path, target);
  return summary(renamed);
}

/**
 * Moves a folder, with everything in it, into another folder (empty or null: the top level), as Move to does in the app. The notes
 * inside keep their ranks but the folder loses its own (it has no place in the new parent's order yet), and their image links get the
 * "../" count of the new depth. ponytail: the folderId line of the notes inside keeps the old path until they are next saved, as in
 * renameFolder; the app reads the folder from the path.
 */
export async function moveFolder(
  vault: string,
  { path, into }: { path: string; into?: string | null },
) {
  const from = folderPath(path);
  const { notes, folders } = await scanVault(vault);
  const current = folders.find((f) => from !== null && sameName(f, from));
  if (!from || !current)
    throw new Error(`There is no folder "${path}". Use list_folders.`);
  const wanted = folderPath(into ?? undefined);
  const parent =
    wanted === null ? null : (folders.find((f) => sameName(f, wanted)) ?? null);
  if (wanted !== null && parent === null)
    throw new Error(
      `There is no folder "${into}" to move it into. Use list_folders, or create_folder first.`,
    );
  const asFolder = (id: string): Folder => ({
    id,
    name: fileName(id),
    parentId: dirOf(id),
    createdAt: "",
  });
  const problem = moveProblem(folders.map(asFolder), current, parent);
  if (problem) throw new Error(`"${current}" cannot move there: ${problem}`);
  const to =
    parent === null ? fileName(current) : `${parent}/${fileName(current)}`;
  const shared = (await sharedPlaces(vault)).folders;
  if (
    holdsShare(current, shared) ||
    crossesShare(dirOf(current), parent, shared)
  )
    throw new Error(
      `"${current}", or the folder it leaves or goes into, is shared with other people: move it in Graphene.`,
    );
  const oldRoot = joinPath(vault, current);
  await renameFile(oldRoot, joinPath(vault, to));
  await moveFolderRanks(vault, current, to, true);
  for (const n of notes) {
    const where = n.item.folderId;
    if (where === null) continue;
    const now = reId(where, current, to);
    if (now === where) continue; // not inside the folder
    if (relinkAttachments(n.item.body, where, now) === n.item.body) continue;
    // Read again where it is now (it came along with its folder), so what was typed in it meanwhile is kept
    await updateNoteAt(
      vault,
      joinPath(vault, to) + n.path.slice(oldRoot.length),
      ({ item }) => ({
        ...item,
        folderId: now,
        body: relinkAttachments(item.body, where, now),
      }),
    );
  }
  return { path: to };
}

/** A folder named the way list_folders gives it, as the vault spells it (any case), or an error. */
function knownFolder(folders: string[], given: string): string {
  const path = folderPath(given);
  const found =
    path === null ? undefined : folders.find((f) => sameName(f, path));
  if (!found)
    throw new Error(`There is no folder "${given}". Use list_folders.`);
  return found;
}

/**
 * Puts notes first in a folder, in the order given; the others follow as they were (mcp/ranking). Only the notes named are
 * written, and only when their rank changes. The order shows when the folder is set to "Order by hand" in the app.
 */
export async function orderNotes(
  vault: string,
  { folder, ids }: { folder?: string; ids: string[] },
) {
  const { notes, folders } = await scanVault(vault);
  const place = folder?.trim() ? knownFolder(folders, folder) : null;
  const siblings = notes.filter((n) => n.item.folderId === place);
  checkIds(
    ids,
    siblings.map((n) => n.item.id),
    place === null ? "the notes outside any folder" : `the notes of "${place}"`,
  );
  const named = new Set(ids);
  const ranks = rankFirst(
    ids,
    siblings.filter((n) => !named.has(n.item.id)).map((n) => n.item.order),
  );
  let changed = 0;
  for (const n of siblings) {
    const rank = ranks[n.item.id];
    if (rank === undefined || n.item.order === rank) continue;
    await updateNoteAt(vault, n.path, ({ item }) => ({ ...item, order: rank }));
    changed++;
  }
  return { folder: place, first: ids, changed };
}

/** The ranks of the folders (.folder-order.json), whole; what is not a number is left out, as the app reads it. */
async function readFolderRanks(file: string): Promise<Record<string, number>> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    if (raw === null || typeof raw !== "object") return {};
    return Object.fromEntries(
      Object.entries(raw).filter(
        (e): e is [string, number] =>
          typeof e[1] === "number" && Number.isFinite(e[1]),
      ),
    );
  } catch {
    return {}; // no order, or not readable: the app treats that as no order too
  }
}

/** Puts folders first among their siblings (the folders of `parent`, or the top level), as orderNotes does for notes. */
export async function orderFolders(
  vault: string,
  { parent, ids }: { parent?: string; ids: string[] },
) {
  const { folders } = await scanVault(vault);
  const under = parent?.trim() ? knownFolder(folders, parent) : null;
  const siblings = folders.filter((f) => dirOf(f) === under);
  const named = ids.map((id) => knownFolder(folders, id));
  checkIds(
    named,
    siblings,
    under === null ? "the top-level folders" : `the folders of "${under}"`,
  );
  const file = joinPath(vault, FOLDER_ORDER_FILE);
  const ranks = await readFolderRanks(file);
  const fresh = rankFirst(
    named,
    siblings.filter((f) => !named.includes(f)).map((f) => ranks[f]),
  );
  const changed = Object.entries(fresh).filter(([f, r]) => ranks[f] !== r);
  if (changed.length)
    await writeAtomic(
      nodeFs,
      file,
      JSON.stringify({ ...ranks, ...Object.fromEntries(changed) }, null, 2),
    );
  return { parent: under, first: named, changed: changed.length };
}
