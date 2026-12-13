// The shares of one vault on this device. A share is a folder (or a task list) of the vault whose notes sync to a scope of their own
// (partition.ts keeps the two apart); this is what the device writes down about it: one file per share, `.graphene/shares/<scope>.json`,
// with what is mounted, who set it up, and the share's own sync state. The device is "set up" for a share when the file is there.
// The file is the device's own: another device of the same person has its own, with its own folder name.
import type { Mount, StateFile } from "./partition";
import { SAFE_SCOPE } from "./payload";
import type { SyncState } from "./types";
import { parseSyncState } from "./vaultStore";

export interface ShareRecord {
  v: 1;
  /** The server's id of the share. Also the file's name, so it is checked before it is used as one (`SAFE_SCOPE`). */
  scope: string;
  /** What is mounted: the path of a folder of the vault (a folder share), or the id of a task list (a task list share). One of the two. */
  root?: string;
  list?: string;
  /** What the share is called on the server, for what is said about it. */
  name: string;
  role: "owner" | "editor";
  /** Who shared it, as the server names them (the part of their address before the @); not for the owner. For "Anna's plan ended". */
  from?: string;
  /** The account that set it up on this device: another account that signs in here does not sync it, and never detaches it. */
  user: string;
  state: SyncState;
}

/** The disk side of the records, next to `VaultIo`: the Tauri one is in vaultIoTauri.ts, the fake one in testing/fakeIo.ts. */
export interface ShareDisk {
  /** The scope ids that have a record. */
  list(): Promise<string[]>;
  read(scope: string): Promise<string | null>;
  write(scope: string, text: string): Promise<void>;
  remove(scope: string): Promise<void>;
  /** Makes a folder of the vault (and the ones above it): where an accepted share goes. */
  makeFolder(path: string): Promise<void>;
}

export const isFolderShare = (
  r: ShareRecord,
): r is ShareRecord & { root: string } => r.root !== undefined;

function parseShare(text: string): ShareRecord | null {
  try {
    const v = JSON.parse(text) as Partial<ShareRecord>;
    const state = parseSyncState(JSON.stringify(v.state ?? null));
    const folder = typeof v.root === "string";
    const list = typeof v.list === "string";
    if (
      typeof v.scope !== "string" ||
      !SAFE_SCOPE.test(v.scope) ||
      folder === list || // exactly one of the two
      typeof v.name !== "string" ||
      (v.role !== "owner" && v.role !== "editor") ||
      typeof v.user !== "string" ||
      !state ||
      state.scope !== v.scope
    )
      return null;
    return {
      v: 1,
      scope: v.scope,
      ...(folder ? { root: v.root } : { list: v.list }),
      name: v.name,
      role: v.role,
      ...(typeof v.from === "string" ? { from: v.from } : {}),
      user: v.user,
      state,
    };
  } catch {
    return null;
  }
}

const serializeShare = (r: ShareRecord): string => JSON.stringify(r, null, 1);

/** The records of a vault. A file that is not a record is left out and left alone (an older or newer build wrote it). */
export async function loadShares(disk: ShareDisk): Promise<ShareRecord[]> {
  const out: ShareRecord[] = [];
  for (const scope of await disk.list()) {
    if (!SAFE_SCOPE.test(scope)) continue;
    const text = await disk.read(scope);
    const rec = text === null ? null : parseShare(text);
    if (rec) out.push(rec);
  }
  return out;
}

export const saveShare = (disk: ShareDisk, rec: ShareRecord) =>
  disk.write(rec.scope, serializeShare(rec));

export const mountOfShare = (r: ShareRecord): Mount =>
  r.root !== undefined
    ? { scope: r.scope, root: r.root }
    : { scope: r.scope, list: r.list as string };

/**
 * Where a share's run keeps its sync state: inside its record, and only while the record is there. The state is written by changing
 * that one field of the file as it is then, so a rename of the folder that was recorded meanwhile is not undone, and a share that was
 * detached meanwhile does not come back.
 */
export function stateFileOf(disk: ShareDisk, scope: string): StateFile {
  const record = async () => {
    const text = await disk.read(scope);
    return text === null ? null : parseShare(text);
  };
  return {
    async readState() {
      const r = await record();
      return r ? JSON.stringify(r.state) : null;
    },
    async writeState(text) {
      const [r, state] = [await record(), parseSyncState(text)];
      if (r && state) await saveShare(disk, { ...r, state });
    },
  };
}

// A share the person turned down on this device (kept it as their own copy here) is a file of its own, `off-<scope>.json` next to
// the records; it is no record (`loadShares` leaves it out), and the automatic set-up skips what it names.
const OFF = "off-";
export const turnDown = (disk: ShareDisk, scope: string) =>
  disk.write(OFF + scope, "off");
export const turnUp = (disk: ShareDisk, scope: string) =>
  disk.remove(OFF + scope);
export async function turnedDown(disk: ShareDisk): Promise<Set<string>> {
  return new Set(
    (await disk.list())
      .filter((name) => name.startsWith(OFF))
      .map((name) => name.slice(OFF.length)),
  );
}

/** Changes what one field of a record holds, as the file is now; nothing when the record is gone. */
export async function updateShare(
  disk: ShareDisk,
  scope: string,
  change: (r: ShareRecord) => ShareRecord,
): Promise<void> {
  const text = await disk.read(scope);
  const r = text === null ? null : parseShare(text);
  if (r) await saveShare(disk, change(r));
}
