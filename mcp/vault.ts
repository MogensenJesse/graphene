// The vault as the MCP server sees it: scan, read and write notes on disk with node:fs. The app does the same through
// Tauri's fs plugin in src/lib/vault/itemFiles.ts; keep the scan rules (what is skipped, where a note's folder comes from) in step.
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { parseNoteFile, serializeItem } from "../src/lib/fileFormat";
import { fileName, joinPath, relativePath } from "../src/lib/paths";
import { sleep } from "../src/lib/utils";
import { type AtomicFs, writeAtomic } from "../src/lib/vault/atomicWrite";
import { ATTACH_DIR } from "../src/lib/vault/attachments";
import {
  assistantVaults,
  folderName,
  parseVaultConfig,
  pathKey,
  type VaultConfig,
} from "../src/lib/vault/vaultList";
import type { Item } from "../src/types";

/** A note and the file it was read from (which is not always the name the app would give it). */
export interface Note {
  item: Item;
  path: string;
}

async function loadNote(vault: string, path: string): Promise<Note | null> {
  let parsed: Item;
  try {
    parsed = parseNoteFile(await readFile(path, "utf8"));
  } catch {
    return null; // like the app: a file that cannot be read is not a note
  }
  if (!parsed.id) return null;
  // The folder a note sits in wins over the one its frontmatter remembers
  const rel = relativePath(vault, path);
  const slash = rel.lastIndexOf("/");
  return {
    item: {
      ...parsed,
      folderId: slash < 0 ? parsed.folderId : rel.slice(0, slash),
    },
    path,
  };
}

const cannotRead = (vault: string, err: unknown) =>
  `Cannot read the vault folder "${vault}": ${err instanceof Error ? err.message : err}`;

/** The markdown files and the folders of the vault. Dot entries (.trash, .git) and the root attachments folder are not content. */
async function listVaultFiles(
  vault: string,
): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      if (
        entry.isDirectory() &&
        dir === vault &&
        entry.name.toLowerCase() === ATTACH_DIR
      )
        continue;
      const path = joinPath(dir, entry.name);
      if (entry.isDirectory()) {
        folders.push(relativePath(vault, path));
        await walk(path);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        files.push(path);
      }
    }
  };
  try {
    await walk(vault);
  } catch (err) {
    throw new Error(cannotRead(vault, err));
  }
  return { files, folders };
}

/** Every note and folder of the vault. */
export async function scanVault(
  vault: string,
): Promise<{ notes: Note[]; folders: string[] }> {
  const { files, folders } = await listVaultFiles(vault);
  const notes = new Map<string, Note>();
  for (const path of files) {
    const note = await loadNote(vault, path);
    if (note) notes.set(note.item.id, note); // two files with one id: the last wins, as in the app
  }
  return { notes: [...notes.values()], folders };
}

/** Rejects unless the vault folder can be listed. Reads nothing in it, so a vault of many thousand notes is checked at once. */
export async function checkVault(vault: string): Promise<void> {
  try {
    await readdir(vault);
  } catch (err) {
    throw new Error(cannotRead(vault, err));
  }
}

/** How many markdown files the vault holds; none of them is read. */
export async function countNoteFiles(vault: string): Promise<number> {
  return (await listVaultFiles(vault)).files.length;
}

// ── Changed meanwhile ─────────────────────────────────────────────────────────────────────────────────────────────────
// The app writes into the vault while an assistant works (autosave, sync), so a note is never written back from a copy read
// earlier without checking that the file is still what was read.

/** What a file looked like: its modified time and size. A different one at write time means someone else changed the file. */
export type Stamp = string;

export async function fileStamp(path: string): Promise<Stamp> {
  const { mtimeMs, size } = await stat(path);
  return `${mtimeMs}:${size}`;
}

/** A write that was refused because the file changed after it was read. `call` in server.ts runs the tool once more. */
export class ChangedError extends Error {
  constructor(what: string) {
    super(
      `${what} changed while it was being updated, so nothing was written over it. Read it again and retry.`,
    );
    this.name = "ChangedError";
  }
}

/** Runs `run`, and once more from a fresh read when a file it meant to write had been changed meanwhile. */
export async function retryChanged<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ChangedError)) throw err;
    return run();
  }
}

export type StampedNote = Note & { stamp: Stamp };

/** The note in this file, read now, with the stamp the file had just before. ChangedError when the file is gone or is no longer a note. */
async function readNoteAt(vault: string, path: string): Promise<StampedNote> {
  const gone = () => new ChangedError(`The note file "${fileName(path)}"`);
  const stamp = await fileStamp(path).catch(() => {
    throw gone();
  });
  const note = await loadNote(vault, path);
  if (!note) throw gone();
  return { ...note, stamp };
}

/**
 * The note with this id, read now. The app names a file after its title and id (itemFileName), so the files whose name ends in the
 * id are tried first, and only the folders are listed. A file named by hand has the id in its frontmatter only: then the whole vault is read.
 */
export async function readNoteById(
  vault: string,
  id: string,
): Promise<StampedNote | null> {
  const { files } = await listVaultFiles(vault);
  const suffix = `-${id}.md`.toLowerCase();
  let found: string | undefined;
  for (const path of files) {
    if (!fileName(path).toLowerCase().endsWith(suffix)) continue;
    if ((await loadNote(vault, path))?.item.id === id) found = path; // the last wins, as in the scan
  }
  if (found === undefined)
    for (const path of files)
      if ((await loadNote(vault, path))?.item.id === id) found = path;
  return found === undefined ? null : readNoteAt(vault, found);
}

/**
 * Reads the note at `path` now, lets `change` make the note to write from it (null: write nothing), and writes it. When the file
 * changed in between, it is read and changed once more.
 */
export async function updateNoteAt(
  vault: string,
  path: string,
  change: (note: Note) => Item | null,
): Promise<void> {
  await retryChanged(async () => {
    const note = await readNoteAt(vault, path);
    const next = change(note);
    if (next !== null) await writeNote(vault, path, next, note.stamp);
  });
}

// ── Busy files ────────────────────────────────────────────────────────────────────────────────────────────────────────

const BUSY = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * Runs a file operation again, up to three times with a growing pause, while the system says the file is in use (EBUSY, EPERM,
 * EACCES): Windows does that for a moment when an antivirus scan, the app's own scan or a sync tool has the file open.
 */
export async function retryBusy<T>(
  op: () => Promise<T>,
  delayMs = 50,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 3 || code === undefined || !BUSY.has(code)) throw err;
      await sleep(delayMs * 2 ** attempt);
    }
  }
}

export const renameFile = (from: string, to: string) =>
  retryBusy(() => rename(from, to));

export const nodeFs: AtomicFs = {
  writeText: (path, text) => writeFile(path, text),
  rename: renameFile,
  remove: (path) => rm(path, { force: true }),
};

/**
 * The error of a write into a vault whose folder is not there (renamed, deleted, a drive disconnected). A recursive `mkdir` would make
 * the folder again, as an empty vault with the note in it, so the writes check first (src/lib/vault/vaultRoot.ts does the same in the app).
 */
export const vaultMissingError = (vault: string): Error =>
  new Error(
    `Nothing was written: the vault folder is not there ("${vault}"). Check that it was not renamed and that its drive is connected.`,
  );

/** Rejects with `vaultMissingError` unless the vault folder itself exists. */
export async function requireVault(vault: string): Promise<void> {
  let there = false;
  try {
    there = (await stat(vault)).isDirectory();
  } catch {
    // a folder that cannot be looked at counts as missing
  }
  if (!there) throw vaultMissingError(vault);
}

/**
 * Writes the note through a temp file next to it (src/lib/vault/atomicWrite, the same helper as the app), so a crash never leaves half a note; the scan skips dot files.
 * The folders below the vault that it sits in are made as needed; the vault's own folder is never made (`requireVault`).
 * With `expected` (the stamp of the read the note came from) the file is checked first and a changed one is not written over: ChangedError.
 * ponytail: a stat, then the rename: that shrinks the window from a whole scan to a few milliseconds but is no lock, and a
 * file system that stamps only whole seconds (FAT) can hide a change made within the same second.
 */
export async function writeNote(
  vault: string,
  path: string,
  item: Item,
  expected?: Stamp,
): Promise<void> {
  await requireVault(vault);
  await mkdir(dirname(path), { recursive: true });
  if (
    expected !== undefined &&
    (await fileStamp(path).catch(() => null)) !== expected
  )
    throw new ChangedError(`The note "${item.title || "Untitled"}"`);
  await writeAtomic(nodeFs, path, serializeItem(item));
}

function appDataDir(env: NodeJS.ProcessEnv): string {
  if (env.APPDATA) return env.APPDATA;
  if (process.platform === "darwin")
    return joinPath(homedir(), "Library/Application Support");
  return env.XDG_DATA_HOME ?? joinPath(homedir(), ".local/share");
}

/** An env value a client left empty, or as the "${user_config.…}" placeholder it never filled in, is no value. */
const envValue = (value: string | undefined) =>
  value && !value.includes("${") ? value : undefined;

/** A vault the assistant can name */
export interface VaultRef {
  name: string;
  path: string;
}

/** Where Graphene keeps its list of vaults (src/lib/vault/vaultList.ts). */
export const configFile = (env: NodeJS.ProcessEnv): string =>
  joinPath(appDataDir(env), "com.graphene.app", "graphene", "config.json");

/** The vaults open to assistants right now, and the name of the one open in Graphene (null when it is not shared). */
interface VaultView {
  vaults: VaultRef[];
  active: string | null;
  /** The Graphene version that last wrote config.json, when it says (src/hooks/useVaults.ts); null for a pinned folder */
  appVersion?: string | null;
}

/** Asked on every tool call, so a vault added, renamed or unshared in Graphene applies without restarting the assistant. */
export type VaultSource = () => Promise<VaultView>;

const NO_VAULT =
  "No vault found. Open Graphene once and choose a vault, or pass --vault <folder> (or set GRAPHENE_VAULT).";

/** What the tools say when the user has opened no vault to assistants. */
export const NONE_SHARED =
  'No vault is shared with AI assistants. In Graphene, open Settings, Vaults, and turn on "Share with AI assistants".';

/** One folder, whatever it is called, as the only vault (the flag, the env variable, tests). */
export function singleVault(path: string): VaultSource {
  const clean = joinPath(path);
  const name = folderName(clean);
  const view = { vaults: [{ name, path: clean }], active: name };
  return async () => view;
}

/**
 * The vaults in the app's config (see src/lib/vault/vaultList.ts), those AI assistants may use. If the file cannot be read for a moment
 * the list from the last good read stays in use.
 */
export function configVaults(env: NodeJS.ProcessEnv): VaultSource {
  const file = configFile(env);
  let lastGood: VaultView | null = null;
  return async () => {
    let config: VaultConfig;
    try {
      config = parseVaultConfig(JSON.parse(await readFile(file, "utf8")));
    } catch {
      if (!lastGood) throw new Error(NO_VAULT);
      return lastGood;
    }
    // Graphene has never had a vault chosen: that is the "open Graphene once" case, not "nothing is open to assistants"
    if (config.vaults.length === 0 && !lastGood) throw new Error(NO_VAULT);
    const vaults = assistantVaults(config).map(({ name, path }) => ({
      name,
      path: joinPath(path),
    }));
    const open = vaults.find(
      (v) =>
        config.active !== null && pathKey(v.path) === pathKey(config.active),
    );
    lastGood = {
      vaults,
      active: open?.name ?? vaults[0]?.name ?? null,
      appVersion:
        typeof config.extra.appVersion === "string"
          ? config.extra.appVersion
          : null,
    };
    return lastGood;
  };
}

/** `--vault <folder>` or GRAPHENE_VAULT pin one vault; otherwise the vaults Graphene shares. */
export function vaultSource(
  argv: string[],
  env: NodeJS.ProcessEnv,
): VaultSource {
  const given = pinnedVault(argv, env);
  return given ? singleVault(given) : configVaults(env);
}

/** The folder the flag or GRAPHENE_VAULT names, if either does. */
export function pinnedVault(
  argv: string[],
  env: NodeJS.ProcessEnv,
): string | undefined {
  const at = argv.indexOf("--vault");
  return (
    (at >= 0 ? argv[at + 1] : undefined) ??
    argv.find((a) => a.startsWith("--vault="))?.slice("--vault=".length) ??
    envValue(env.GRAPHENE_VAULT)
  );
}
