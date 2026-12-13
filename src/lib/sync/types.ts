// The shapes the sync engine works with. The engine (engine.ts) is pure: it talks to the server through `Remote` and to the vault
// through `LocalStore`, so the tests run it over in-memory fakes and the app plugs in the real ones.

/** What one synced doc is: a note, the tasks of one list, the task index (lists and groups) or the folder list. */
export type DocKind = "note" | "tasklist" | "taskindex" | "folders" | "meta";

/** A doc as the server keeps it. `payload` is JSON text (see payload.ts); a deleted doc has an empty one. */
export interface RemoteDoc {
  id: string;
  kind: DocKind;
  rev: number;
  seq: number;
  deleted: boolean;
  payload: string;
}

/** One change to send. `base_rev` is the revision the device last saw (0 for a new doc). */
export interface Change {
  id: string;
  kind: DocKind;
  base_rev: number;
  payload: string;
  deleted: boolean;
}

export interface PushResult {
  accepted: { id: string; rev: number; seq: number }[];
  /** Changes refused because the server's revision had moved on; the next pull brings that revision. */
  conflicts: { id: string }[];
}

/** One version of a doc the server keeps (`list_revs`, migration 006). */
export interface RevInfo {
  rev: number;
  /** When it was saved on the server (ISO time). */
  updatedAt: string;
  /** Who saved it: the local part of their email. */
  updatedBy: string;
  /** Bytes of its payload. */
  size: number;
  /** The newest one: what the doc is now. */
  current: boolean;
}

/** The server, scoped to one synced vault or one share. */
export interface Remote {
  /** The docs changed after `since`, oldest first; `more` says to ask again from the last `seq`; `head` is the newest `seq` there is. */
  pull(
    since: number,
  ): Promise<{ docs: RemoteDoc[]; more: boolean; head: number }>;
  /** The newest `seq` of the vault and nothing else: one cheap read, for asking whether anything is new before a full pull. */
  head(): Promise<number>;
  push(changes: Change[]): Promise<PushResult>;
  /** A doc's payload at a past revision, or null when the server no longer has it. */
  getRev(id: string, rev: number): Promise<string | null>;
  /** The versions the server keeps of a doc, newest first (the first is the current one); empty for a doc it does not have. */
  listRevs(id: string): Promise<RevInfo[]>;
  missingBlobs(names: string[]): Promise<string[]>;
  putBlob(name: string, base64: string): Promise<void>;
  getBlob(name: string): Promise<string | null>;
  /** Asks the server to remove the pictures that nothing uses any more. It decides which, and does nothing when asked again within 12 hours. */
  collectBlobs(): Promise<void>;
}

/** A doc as it is on this device. */
export interface LocalDoc {
  id: string;
  kind: DocKind;
  payload: string;
}

/**
 * What this device last synced of one doc: the server revision it saw and the hash of the payload as the device read it back.
 * `hash` is "" for a doc that is deleted. `stamp` is the store's own note of the file it read (size, time) so that it can skip files
 * that did not change; the engine never looks at it.
 */
export interface DocState {
  kind: DocKind;
  rev: number;
  hash: string;
  stamp?: string;
}

export interface SyncState {
  /** The server's id of the synced vault. */
  scope: string;
  /** The highest `seq` pulled. */
  cursor: number;
  docs: Record<string, DocState>;
  /** The folders here: the id each has on the wire and the path it stood at at the last sync (folderIds.ts). None in a state from before folder ids. */
  folders?: Record<string, string>;
  /** The shares the folder list says folders are: folder id and scope, as the last list this device applied had them (`FolderEntry.share`). Sent back with the list, so a device that has not set a share up does not erase its link. */
  links?: Record<string, string>;
  /** Notes that arrived before their folder did: note id and the folder id they belong in. They wait at the root and are not sent back from there. */
  limbo?: Record<string, string>;
}

/** The vault on this device. */
export interface LocalStore {
  /**
   * The docs that differ from `state` (new or changed, with their payload) and the ones that are gone. A store may skip reading a file
   * whose stamp is the one in `state`; `hash` gives the hash to compare with `state.docs[id].hash`.
   */
  changes(
    state: SyncState,
    hash: (payload: string) => Promise<string>,
  ): Promise<{
    changed: LocalDoc[];
    gone: { id: string; kind: DocKind }[];
  }>;
  /** One doc as it is now, or null. */
  read(id: string, kind: DocKind): Promise<LocalDoc | null>;
  /** Writes a new or changed doc; gives its payload as it reads back from the vault (the normal form). */
  write(doc: LocalDoc): Promise<string>;
  remove(id: string, kind: DocKind): Promise<void>;
  /** The normal form of a payload: what `write` gives back for it. Pure. */
  normalize(kind: DocKind, payload: string): string;
  /** The image file names a payload uses. Pure. */
  imagesIn(kind: DocKind, payload: string): string[];
  readImage(name: string): Promise<string | null>;
  hasImage(name: string): Promise<boolean>;
  writeImage(name: string, base64: string): Promise<void>;
  /** Keeps `state` (after each page and batch, so a stop in the middle loses little). */
  save(state: SyncState): Promise<void>;
}

/** How far a long sync has got, told after each page or batch: receiving counts in `seq` steps of the server, sending in changes. */
export interface SyncProgress {
  phase: "receiving" | "sending";
  done: number;
  total: number;
}

export interface SyncReport {
  /** Docs from the server that changed something in the vault (this device's own pushes coming back do not count). */
  pulled: number;
  pushed: number;
  /** Docs changed on both sides that were merged. */
  merged: number;
  /** Notes made from a clash on the same words. */
  copies: number;
  /** Pictures left out because they are over what the server takes: the notes that use them still went up. */
  skippedImages: number;
}
