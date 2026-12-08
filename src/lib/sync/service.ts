// src/lib/sync/service.ts
// What the app does with the engine: run a sync of one vault (never two at once for the same vault) and say how it went in a sentence,
// turn syncing on for a vault (a new vault on the server) or off, list the vaults on the server that a new device can download, and
// manage the shares of a vault: a folder or a task list whose notes sync to a scope of their own (plan 04 D2, partition.ts).
//
// A run of a vault is one sync per scope, one after the other: the person's own scope first, over the vault without its shared parts, then
// each share, over only its folder or list. A share that the server says the person is not in any more (PT410), or whose owner's plan
// ended (PT411), is not an error: the device lets go of it, and its folder or list is the person's own, with the next run (D7).
import { nanoid } from "nanoid";
import { changeIndex, changeTasks, readIndex } from "../taskFiles";
import { addList, DEFAULT_LIST_ID } from "../taskStore";
import { pathKey } from "../vaultList";
import { VaultMissingError } from "../vaultRoot";
import { api, getSession, leave, syncToken } from "./account";
import { SyncIncomplete, syncVault } from "./engine";
import { dirOf } from "./folderIds";
import { mailInvitation } from "./inviteMail";
import {
  type ActivityEntry,
  ApiError,
  type DeletedDoc,
  type Invitation,
  type ScopeInfo,
} from "./neonApi";
import { AuthError, appHttp, SessionExpired } from "./neonAuth";
import {
  checkMount,
  isFolderMount,
  type Mount,
  MountMissing,
  mountOf,
  moveMounts,
  personalIo,
  seedListState,
  shareFolderIo,
  shareListIo,
  within,
} from "./partition";
import {
  isFolderShare,
  loadShares,
  mountOfShare,
  type ShareRecord,
  saveShare,
  stateFileOf,
  updateShare,
} from "./shares";
import { logSync } from "./syncLog";
import type { Remote, SyncProgress, SyncReport, SyncState } from "./types";
import { clearSyncState, shareDiskTauri, vaultIoTauri } from "./vaultIoTauri";
import {
  createVaultStore,
  loadSyncState,
  safeFolder,
  VaultLooksWiped,
} from "./vaultStore";

export interface SyncStatus {
  state: "idle" | "syncing" | "error";
  /** When the last sync finished well (ms since 1970), or null. */
  at: number | null;
  /** The sentence for the person when `state` is "error"; beside "idle" what was left out, beside "syncing" how far a long sync is. */
  message: string | null;
}

const IDLE: SyncStatus = { state: "idle", at: null, message: null };
const statuses = new Map<string, SyncStatus>();
const statusListeners = new Set<() => void>();

export const getStatus = (vault: string): SyncStatus =>
  statuses.get(pathKey(vault)) ?? IDLE;

export const subscribeStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => void statusListeners.delete(listener);
};

function setStatus(vault: string, next: SyncStatus) {
  statuses.set(pathKey(vault), next);
  for (const listener of statusListeners) listener();
}

// How each share did at its last run, by the share's id: the share's own dialog says so (the vault's status has the first failure)
const shareStatuses = new Map<string, SyncStatus>();

export const getShareStatus = (scope: string): SyncStatus =>
  shareStatuses.get(scope) ?? IDLE;

function setShareStatus(scope: string, next: SyncStatus | null) {
  if (next) shareStatuses.set(scope, next);
  else shareStatuses.delete(scope);
  for (const listener of statusListeners) listener();
}

type Applied = (vault: string, report: SyncReport) => void;
const appliedListeners = new Set<Applied>();

/** Called after a sync that wrote notes or tasks into the vault: the open screen has to read them. */
export const onApplied = (listener: Applied) => {
  appliedListeners.add(listener);
  return () => void appliedListeners.delete(listener);
};

// Told when a vault's shares changed: one was made, set up, left, or let go of, or a folder of one was renamed
const sharesListeners = new Set<() => void>();
export const subscribeShares = (listener: () => void) => {
  sharesListeners.add(listener);
  return () => void sharesListeners.delete(listener);
};
const sharesChanged = () => {
  for (const listener of sharesListeners) listener();
};

/** What a finished sync says when it left pictures out (see MAX_IMAGE in engine.ts). */
export const tooBigImages = (n: number) =>
  n === 1
    ? "One picture is over 6 MB and is not synced; the notes that use it are."
    : `${n} pictures are over 6 MB and are not synced; the notes that use them are.`;

/** What a long sync says while it runs (see `SyncProgress`). */
export const progressText = ({ phase, done, total }: SyncProgress) =>
  phase === "sending"
    ? `Sending ${done.toLocaleString()} of ${total.toLocaleString()}…`
    : `Receiving ${Math.min(99, Math.round((done / Math.max(total, 1)) * 100))}%…`;

/** What a sync says when a note changed on the same lines on two devices: both versions were kept (see `merge.ts`). */
export const conflictCopies = (n: number) =>
  n === 1
    ? 'A note was changed on two devices at the same lines. Both versions are kept: look for the one ending in "(conflict copy)".'
    : `${n} notes were changed on two devices at the same lines. Both versions are kept: look for the ones ending in "(conflict copy)".`;

/** A share that cannot be made or set up as asked, with the reason in plain words. */
export class ShareError extends Error {}

/** The sentence for a failure; what the person can do is in it. */
export function explain(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.needsPaidTier)
      return "Sync is a paid feature, and this account is on the free plan.";
    if (err.overQuota)
      return "Your synced notes are over the storage limit, so nothing new was sent. Nothing is lost here: delete what you no longer need and it syncs again.";
    if (err.tooBusy)
      return "A lot of changes were sent in a short time, so syncing is paused for a minute. It goes on by itself.";
    if (err.notInShare) return "You are not in this share any more.";
    if (err.shareClosed)
      return "The owner's plan ended, so this share is closed.";
    if (err.status === 403)
      return "This account no longer has access to this synced vault.";
    return `The sync service refused: ${err.message}`;
  }
  if (
    err instanceof AuthError ||
    err instanceof VaultLooksWiped ||
    err instanceof MountMissing ||
    err instanceof ShareError
  )
    return err.message;
  if (err instanceof SyncIncomplete) return `${err.message}.`;
  if (err instanceof VaultMissingError)
    return "The vault's folder is not there, so nothing was synced.";
  console.error("[sync]", err);
  return "Could not reach the sync service. Your notes stay as they are here and sync when it is back.";
}

/** The sentence for a failure of one share's run: it says which share, and some refusals mean something else for a member. */
function explainShare(rec: ShareRecord, err: unknown): string {
  const what = isFolderShare(rec) ? "folder" : "task list";
  let text: string;
  if (err instanceof ApiError && err.status === 403)
    text = `You are not in this share any more, or it was ended. Open Share… and choose to keep the ${what} as your own copy.`;
  else if (err instanceof ApiError && err.overQuota && rec.role !== "owner")
    text = `${rec.from ?? "The owner"} is over the storage limit, so nothing new was sent to this share. Nothing is lost here.`;
  else text = explain(err);
  return `"${rec.name}": ${text}`;
}

/** What the diagnostics get for a failure: the kind and the server's code, never its message (that can hold a path). */
export function failureCode(err: unknown): string {
  if (err instanceof ApiError)
    return `the server refused (HTTP ${err.status}${err.code ? `, ${err.code}` : ""})`;
  if (err instanceof AuthError) return "sign-in problem";
  if (err instanceof VaultLooksWiped) return "the vault looks wiped";
  if (err instanceof MountMissing) return "a shared folder is missing";
  if (err instanceof SyncIncomplete)
    return "incomplete (a read or a write failed)";
  if (err instanceof VaultMissingError) return "the vault folder is missing";
  return `not reached or unexpected (${err instanceof Error ? err.name : typeof err})`;
}

// Folders chosen to download a server vault into, before the vault is on the list: the first sync of the folder makes its state
const expected = new Map<string, string>();

/** `vault` is a new, empty folder that is about to be added as a vault: its first sync downloads the server's vault `scope`. */
export function expectDownload(vault: string, scope: string) {
  expected.set(pathKey(vault), scope);
}

const fresh = (scope: string): SyncState => ({ scope, cursor: 0, docs: {} });

// The server removes pictures no note uses any more (migration 007, plan 05 P3) when asked, and refuses to look more than once in 12 hours
// per vault; this is the same limit here so a busy vault does not ask after every sync. Kept in memory: a restart asks once more.
const COLLECT_EVERY_MS = 12 * 3_600_000;
const collectedAt = new Map<string, number>();

/** After a full sync: asks the server to collect unused pictures. The answer does not matter to the sync, and a failure waits for the next time. */
function collectUnused(scope: string, remote: Pick<Remote, "collectBlobs">) {
  if (Date.now() - (collectedAt.get(scope) ?? 0) < COLLECT_EVERY_MS) return;
  collectedAt.set(scope, Date.now());
  remote.collectBlobs().catch(() => {});
}

const NOTHING: SyncReport = {
  pulled: 0,
  pushed: 0,
  merged: 0,
  copies: 0,
  skippedImages: 0,
};
const plus = (a: SyncReport, b: SyncReport): SyncReport => ({
  pulled: a.pulled + b.pulled,
  pushed: a.pushed + b.pushed,
  merged: a.merged + b.merged,
  copies: a.copies + b.copies,
  skippedImages: a.skippedImages + b.skippedImages,
});

const describe = (r: SyncReport) =>
  `pulled ${r.pulled}, pushed ${r.pushed}, merged ${r.merged}, copies ${r.copies}${r.skippedImages > 0 ? `, pictures left out ${r.skippedImages}` : ""}`;

const isQuiet = (r: SyncReport) =>
  r.pulled + r.pushed + r.merged + r.copies === 0;

/** What the person is told when the device lets go of a share (PT410: removed, left or ended; PT411: the owner's plan ended). */
function letGoNotice(rec: ShareRecord, closed: boolean): string {
  const what = isFolderShare(rec) ? "folder" : "task list";
  return closed
    ? `${rec.from ?? "The owner"}'s plan ended. "${rec.name}" is now your own copy and is no longer shared.`
    : `You are not in "${rec.name}" any more. The ${what} is now your own copy and is no longer shared.`;
}

async function once(vault: string, quick: boolean): Promise<SyncReport | null> {
  const io = vaultIoTauri(vault);
  const disk = shareDiskTauri(vault);
  let state: SyncState | null;
  let shares: ShareRecord[];
  try {
    state = await loadSyncState(io);
    const wanted = expected.get(pathKey(vault));
    if (!state && wanted) {
      expected.delete(pathKey(vault));
      state = fresh(wanted);
      await io.writeState(JSON.stringify(state));
    }
    shares = await loadShares(disk);
  } catch (err) {
    setStatus(vault, {
      ...getStatus(vault),
      state: "error",
      message: explain(err),
    });
    return null;
  }
  if (!state && shares.length === 0) {
    statuses.delete(pathKey(vault));
    return null;
  }
  const before = getStatus(vault);
  const user = getSession()?.userId;
  if (!user) {
    setStatus(vault, {
      ...before,
      state: "error",
      message: "You are signed out. Sign in under Account to keep syncing.",
    });
    logSync(state?.scope ?? shares[0].scope, "error signed out");
    return null;
  }
  // No message while it runs: the one of the last sync (a left-out picture) comes back with the next result, and a long sync puts its progress here
  setStatus(vault, { ...before, state: "syncing", message: null });
  const progress = (p: SyncProgress) =>
    setStatus(vault, { ...before, state: "syncing", message: progressText(p) });

  let report = NOTHING;
  let failure: string | null = null;
  let notice = carried.get(pathKey(vault)) ?? null;
  carried.delete(pathKey(vault));
  const fail = (message: string) => {
    failure ??= message;
  };

  if (state) {
    // The mounts are what the personal view hides; a folder that another device renamed is told to them, and written down after the run
    const moved = new Set<string>();
    try {
      const remote = api().remote(state.scope);
      const view =
        shares.length === 0
          ? io
          : personalIo(io, vault, () => shares.map(mountOfShare), {
              newId: nanoid,
              onMoved: (from, to) => {
                const next = moveMounts(shares.map(mountOfShare), from, to);
                shares.forEach((rec, i) => {
                  const m: Mount = next[i];
                  if (isFolderMount(m) && m.root !== rec.root) {
                    rec.root = m.root;
                    moved.add(rec.scope);
                  }
                });
              },
            });
      const mine = await syncVault(
        {
          remote,
          local: createVaultStore(vault, view, state),
          newId: nanoid,
          progress,
        },
        state,
        { quick },
      );
      report = plus(report, mine);
      if (!isQuiet(mine)) logSync(state.scope, describe(mine));
      if (!quick) collectUnused(state.scope, remote);
    } catch (err) {
      fail(explain(err));
      logSync(state.scope, `error: ${failureCode(err)}`);
    }
    for (const scope of moved) {
      const rec = shares.find((r) => r.scope === scope);
      if (rec)
        await updateShare(disk, scope, (r) => ({ ...r, root: rec.root })).catch(
          () => {},
        );
    }
  }

  for (const rec of [...shares]) {
    if (rec.user !== user) {
      // Another account is signed in here: this share is not theirs to sync, and not theirs to let go of
      setShareStatus(rec.scope, {
        state: "error",
        at: null,
        message: `"${rec.name}" was set up here by another account, so it is not synced while this one is signed in.`,
      });
      continue;
    }
    setShareStatus(rec.scope, {
      ...getShareStatus(rec.scope),
      state: "syncing",
      message: null,
    });
    try {
      const stateFile = stateFileOf(disk, rec.scope);
      const view = isFolderShare(rec)
        ? shareFolderIo(io, () => rec.root ?? "", stateFile, nanoid)
        : shareListIo(io, vault, rec.list ?? "", stateFile);
      if (!isFolderShare(rec)) seedListState(rec.state, rec.list ?? "");
      const mine = await syncVault(
        {
          remote: api().remote(rec.scope),
          local: createVaultStore(vault, view, rec.state),
          newId: nanoid,
          progress,
        },
        rec.state,
        { quick },
      );
      report = plus(report, mine);
      if (!isQuiet(mine)) logSync(rec.scope, describe(mine));
      setShareStatus(rec.scope, {
        state: "idle",
        at: Date.now(),
        message: null,
      });
    } catch (err) {
      if (err instanceof ApiError && (err.notInShare || err.shareClosed)) {
        // Not an error: the device lets go of the share. Its folder or list is the person's own from the next run on.
        await disk.remove(rec.scope);
        shares = shares.filter((r) => r.scope !== rec.scope);
        setShareStatus(rec.scope, null);
        notice = letGoNotice(rec, err.shareClosed);
        carried.set(pathKey(vault), notice);
        logSync(rec.scope, `let go: ${failureCode(err)}`);
        again.add(pathKey(vault));
        sharesChanged();
      } else {
        const message = explainShare(rec, err);
        fail(message);
        setShareStatus(rec.scope, { state: "error", at: null, message });
        logSync(rec.scope, `error: ${failureCode(err)}`);
      }
    }
  }

  if (failure !== null) {
    setStatus(vault, { ...before, state: "error", message: failure });
    return null;
  }
  // The note about left-out pictures stays through syncs that do nothing (the one that sent the note is followed by one that
  // finds nothing to send), and goes with the next sync that does something
  setStatus(vault, {
    state: "idle",
    at: Date.now(),
    message:
      notice ??
      (report.skippedImages > 0
        ? tooBigImages(report.skippedImages)
        : isQuiet(report) && before.state === "idle"
          ? before.message
          : null),
  });
  if (report.pulled + report.merged + report.copies > 0)
    for (const listener of appliedListeners) listener(vault, report);
  return report;
}

const running = new Map<string, Promise<SyncReport | null>>();
const again = new Set<string>();
// What a run that let go of a share has to say, until the pass it asked for has run (that one does something, and would clear it)
const carried = new Map<string, string>();

/**
 * Syncs one vault, if it is one that syncs (or has a share) and this device is signed in. A call while one runs does not start a second:
 * it asks for one more pass when the running one ends, so a change made during a sync is not left until the next trigger. `quick` is the
 * poll of a window left open: with nothing changed here and nothing new on the server it costs one `head` call per scope (see `syncVault`).
 */
export function syncVaultNow(
  vault: string,
  quick = false,
): Promise<SyncReport | null> {
  const key = pathKey(vault);
  const active = running.get(key);
  if (active) {
    if (!quick) again.add(key); // a poll has nothing to add to a sync that is running
    return active;
  }
  const run = (async () => {
    let last: SyncReport | null = null;
    let first = quick;
    try {
      do {
        again.delete(key);
        last = await once(vault, first);
        first = false; // the pass that was asked for during this one is a full one
      } while (again.has(key) && last !== null);
    } finally {
      running.delete(key);
    }
    return last;
  })();
  running.set(key, run);
  return run;
}

/** The server's id for this vault when it syncs here, else null. */
export async function pairedScope(vault: string): Promise<string | null> {
  try {
    return (await loadSyncState(vaultIoTauri(vault)))?.scope ?? null;
  } catch {
    return null;
  }
}

/**
 * Starts syncing a vault that is not synced yet: a new vault is made on the server (the paid-tier check is there: a free account
 * gets PT402 and nothing is made) and the first sync uploads everything. Never joins a vault that already has notes to one on the server.
 */
export async function startSyncing(vault: string, name: string) {
  const io = vaultIoTauri(vault);
  if (await loadSyncState(io)) return;
  const scope = await api().createVault(name);
  await io.writeState(JSON.stringify(fresh(scope)));
  void syncVaultNow(vault);
}

/** Stops syncing this vault on this device. The notes stay here and on the server. */
export async function stopSyncing(vault: string) {
  await clearSyncState(vault);
  statuses.delete(pathKey(vault));
  for (const listener of statusListeners) listener();
}

/** Deletes this vault's copy on the server, with its history and pictures, then stops syncing it here. The notes stay on every device. */
export async function deleteSyncedCopy(vault: string, scope: string) {
  await api().deleteVault(scope);
  await stopSyncing(vault);
}

/**
 * Deletes the account and every synced copy on the server, then forgets it here: each of `vaults` stops syncing (its notes stay), lets
 * go of its shares (their folders stay, as plain folders) and this device signs out. The server goes first: when it refuses (it does
 * while others are in a share of the account), nothing here has changed. The other devices find out at their next sync.
 */
export async function deleteAccount(vaults: string[]) {
  await api().deleteAccount();
  await Promise.all(
    vaults.map(async (v) => {
      await stopSyncing(v);
      await forgetShares(v);
    }),
  );
  await leave();
}

/** The vaults of this account on the server. */
export async function remoteVaults(): Promise<ScopeInfo[]> {
  return (await api().listScopes()).filter((s) => s.kind === "vault");
}

// ── Shares ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A share of a vault as the screens need it. `at` is the folder's path in the vault (a folder share) or the list's id (a list share). */
export interface ShareInfo {
  scope: string;
  kind: "folder" | "list";
  at: string;
  name: string;
  role: "owner" | "editor";
  from?: string;
}

const infoOf = (r: ShareRecord): ShareInfo => ({
  scope: r.scope,
  kind: isFolderShare(r) ? "folder" : "list",
  at: r.root ?? r.list ?? "",
  name: r.name,
  role: r.role,
  ...(r.from ? { from: r.from } : {}),
});

/** The shares this vault has on this device. */
export async function listShares(vault: string): Promise<ShareInfo[]> {
  try {
    return (await loadShares(shareDiskTauri(vault))).map(infoOf);
  } catch {
    return [];
  }
}

/** The shares of this account on the server (the vault's own are not in it): what a new device can set up. */
export async function remoteShares(): Promise<ScopeInfo[]> {
  return (await api().listScopes()).filter((s) => s.kind === "share");
}

const requireUser = (): string => {
  const user = getSession()?.userId;
  if (!user) throw new SessionExpired();
  return user;
};

/** The ids of the folders of the vault, and the mounts it has. */
async function layout(vault: string) {
  const [scan, shares] = await Promise.all([
    vaultIoTauri(vault).scan(),
    loadShares(shareDiskTauri(vault)),
  ]);
  return {
    folders: scan.folders.map((f) => f.id),
    shares,
    mounts: shares.map(mountOfShare),
  };
}

/** Where a share can go in this vault: the folders that are not in a share, and the lists that are not shared (and not the default one). */
export async function placesFor(
  vault: string,
): Promise<{ folders: string[]; lists: { id: string; name: string }[] }> {
  const { folders, mounts, shares } = await layout(vault);
  const lists = (await readIndex(vaultIoTauri(vault).tasks, vault)).lists;
  return {
    folders: folders.filter((f) => !mountOf(f, mounts)).sort(),
    lists: lists.filter(
      (l) => l.id !== DEFAULT_LIST_ID && !shares.some((s) => s.list === l.id),
    ),
  };
}

/** Whether a folder can be made at `path` for a share that is accepted: the place is free and not in another share. */
function checkNewFolder(
  path: string,
  folders: string[],
  mounts: readonly Mount[],
): string | null {
  if (safeFolder(path) !== path)
    return "That is not a name this app can use for a folder.";
  if (folders.some((f) => f.toLowerCase() === path.toLowerCase()))
    return "A folder with that name is there already.";
  const parent = dirOf(path);
  if (parent !== null && !folders.includes(parent))
    return "The folder it goes into is not in the vault.";
  if (mountOf(parent, mounts)) return "That place is in a share already.";
  return null;
}

/**
 * Shares a folder of the vault: a share is made on the server (a free account is refused there) and the folder's notes go into it with
 * the next sync, out of the person's own scope. Everything below the folder is part of the share. Gives the share's id.
 */
export async function shareFolder(
  vault: string,
  folder: string,
  name: string,
): Promise<string> {
  const user = requireUser();
  const { folders, mounts } = await layout(vault);
  const why = checkMount(folder, mounts, folders);
  if (why) throw new ShareError(why);
  return makeShare(vault, name, user, { root: folder });
}

/** Shares a task list (not the one every vault has). */
export async function shareList(
  vault: string,
  list: string,
  name: string,
): Promise<string> {
  const user = requireUser();
  if (list === DEFAULT_LIST_ID)
    throw new ShareError(
      'The list called "Tasks" cannot be shared. Make a list of its own and share that.',
    );
  const io = vaultIoTauri(vault);
  const { shares } = await layout(vault);
  if (!(await readIndex(io.tasks, vault)).lists.some((l) => l.id === list))
    throw new ShareError("That list is not in the vault.");
  if (shares.some((s) => s.list === list))
    throw new ShareError("That list is shared already.");
  const scope = await makeShare(vault, name, user, { list }, async () => {
    // The list's file is there, empty or not, so the share has its list from the start: that is how the person who joins can tell a
    // list from a folder
    await changeTasks(io.tasks, vault, list, (t) => [...t]);
  });
  return scope;
}

async function makeShare(
  vault: string,
  name: string,
  user: string,
  at: { root: string } | { list: string },
  prepare?: () => Promise<void>,
): Promise<string> {
  const disk = shareDiskTauri(vault);
  const scope = await api().createShare(name);
  try {
    await prepare?.();
    await saveShare(disk, {
      v: 1,
      scope,
      ...at,
      name,
      role: "owner",
      user,
      state: fresh(scope),
    });
  } catch (err) {
    // Not written down here: the share would be on the server with nobody to use it
    await api()
      .stopSharing(scope)
      .catch(() => {});
    throw err;
  }
  sharesChanged();
  void syncVaultNow(vault);
  return scope;
}

/** Whether a share is a task list, from what it holds (its list's doc): a share that is empty is a folder. */
async function listOf(scope: string): Promise<string | null> {
  const { docs } = await api().remote(scope).pull(0);
  return docs.find((d) => d.kind === "tasklist" && !d.deleted)?.id ?? null;
}

/**
 * Accepts an invitation and puts the share into the vault as `folder` (a new folder, which the person named and placed). A share that is
 * a task list becomes a list of the vault named like the last part of `folder` instead. Everything is checked before the server is asked,
 * so a name that is not allowed does not leave a share accepted and not set up.
 */
export async function acceptInvitation(
  vault: string,
  invite: Invitation,
  folder: string,
): Promise<void> {
  const user = requireUser();
  const { folders, mounts } = await layout(vault);
  const why = checkNewFolder(folder, folders, mounts);
  if (why) throw new ShareError(why);
  const scope = await api().acceptInvite(invite.id);
  await mount(vault, {
    scope,
    name: invite.share,
    role: "editor",
    from: invite.from,
    user,
    at: { folder, listName: folder.slice(folder.lastIndexOf("/") + 1) },
  });
}

/**
 * Sets up a share of the account that this device does not have yet (an invitation accepted on another device, or the owner's own
 * share): `folder` is the folder of the vault it goes into, which is the empty one the other device's folder list brought. A list share
 * goes into `list`, one of the vault's lists.
 */
export async function setUpShare(
  vault: string,
  share: ScopeInfo,
  at: { folder: string } | { list: string },
): Promise<void> {
  const user = requireUser();
  const { folders, mounts, shares } = await layout(vault);
  if (shares.some((s) => s.scope === share.id)) return;
  if ("folder" in at) {
    const why = checkMount(at.folder, mounts, folders);
    if (why) throw new ShareError(why);
  } else if (
    !(await readIndex(vaultIoTauri(vault).tasks, vault)).lists.some(
      (l) => l.id === at.list,
    ) ||
    at.list === DEFAULT_LIST_ID ||
    shares.some((s) => s.list === at.list)
  )
    throw new ShareError("That list cannot be the shared one.");
  await saveShare(shareDiskTauri(vault), {
    v: 1,
    scope: share.id,
    ...("folder" in at ? { root: at.folder } : { list: at.list }),
    name: share.name,
    role: share.role,
    user,
    state: fresh(share.id),
  });
  sharesChanged();
  void syncVaultNow(vault);
}

/** How many notes (live or in the trash) are in a folder of the vault: setting a share up in a folder that has some adds them to it. */
export async function notesIn(vault: string, folder: string): Promise<number> {
  const s = await vaultIoTauri(vault).scan();
  return s.notes.filter((n) =>
    within(folder, n.trashed ? n.folderId : dirOf(n.path)),
  ).length;
}

async function mount(
  vault: string,
  s: {
    scope: string;
    name: string;
    role: "owner" | "editor";
    from?: string;
    user: string;
    at: { folder: string; listName: string };
  },
): Promise<void> {
  const io = vaultIoTauri(vault);
  const list = await listOf(s.scope);
  let at: { root: string } | { list: string };
  if (list === null) {
    await shareDiskTauri(vault).makeFolder(s.at.folder);
    at = { root: s.at.folder };
  } else {
    await changeIndex(io.tasks, vault, (index) =>
      index.lists.some((l) => l.id === list)
        ? index
        : addList(index, { id: list, name: s.at.listName }),
    );
    at = { list };
  }
  await saveShare(shareDiskTauri(vault), {
    v: 1,
    scope: s.scope,
    ...at,
    name: s.name,
    role: s.role,
    ...(s.from ? { from: s.from } : {}),
    user: s.user,
    state: fresh(s.scope),
  });
  sharesChanged();
  void syncVaultNow(vault);
}

/**
 * Lets go of a share on this device only: the folder (or the list) stays as it is, as the person's own, and the next sync puts its notes
 * into their own scope. Nothing is told to the server and the share goes on for the others.
 */
export async function detachShare(vault: string, scope: string) {
  await shareDiskTauri(vault).remove(scope);
  setShareStatus(scope, null);
  sharesChanged();
  void syncVaultNow(vault);
}

async function forgetShares(vault: string) {
  const disk = shareDiskTauri(vault);
  for (const scope of await disk.list()) {
    await disk.remove(scope);
    setShareStatus(scope, null);
  }
  sharesChanged();
}

/** A member leaves a share: the server first, then the device. A share the server no longer has them in is let go of all the same. */
export async function leaveShare(vault: string, scope: string) {
  try {
    await api().leaveShare(scope);
  } catch (err) {
    if (!(err instanceof ApiError && err.notInShare)) throw err;
  }
  await detachShare(vault, scope);
}

/** The owner ends a share for everyone; each keeps what is on their own device (and this one keeps the folder). */
export async function stopSharing(vault: string, scope: string) {
  try {
    await api().stopSharing(scope);
  } catch (err) {
    if (!(err instanceof ApiError && err.notInShare)) throw err;
  }
  await detachShare(vault, scope);
}

/**
 * Invites an address to a share and asks the website to mail it. The invitation is made either way: `mailed` false means the person is not
 * told yet, and the screen says to tell them to sign in with that address.
 */
export async function inviteByEmail(
  scope: string,
  email: string,
): Promise<{ id: string; mailed: boolean }> {
  const id = await api().invite(scope, email.trim());
  return { id, mailed: await mailInvitation(appHttp, syncToken, id) };
}

/** What was deleted in a share and can be had back, newest first. */
export const shareTrash = (scope: string): Promise<DeletedDoc[]> =>
  api().listDeleted(scope);

/** The newest changes in a share, newest first. */
export const shareActivity = (scope: string): Promise<ActivityEntry[]> =>
  api().activity(scope);

/**
 * Puts a deleted note or list back into its share: its last text is pushed as a new revision on top of the deletion, and every device
 * gets it with its next sync (the next one here too: a restore changes nothing in the vault by itself).
 */
export async function restoreDeleted(scope: string, doc: DeletedDoc) {
  const remote = api().remote(scope);
  const payload = await remote.getRev(doc.id, doc.from_rev);
  if (payload === null || payload === "")
    throw new ShareError("The server no longer has the text of that one.");
  const { conflicts } = await remote.push([
    { id: doc.id, kind: doc.kind, base_rev: doc.rev, payload, deleted: false },
  ]);
  if (conflicts.length > 0)
    throw new ShareError(
      "Someone changed it just now. Look at the list again and try again.",
    );
}

/** The owner empties one item of a share's trash for good. */
export const purgeDeleted = (scope: string, id: string) =>
  api().purgeDeleted(scope, id);

/**
 * The app renamed or moved the folder `from` to `to`: a share's folder follows it. (A rename by another program cannot be told; the
 * share's next sync stops with "the shared folder is not in the vault" instead of sending that every note was deleted.)
 */
export async function folderMoved(vault: string, from: string, to: string) {
  const disk = shareDiskTauri(vault);
  const shares = await loadShares(disk);
  const next = moveMounts(shares.map(mountOfShare), from, to);
  let any = false;
  for (const [i, rec] of shares.entries()) {
    const m = next[i];
    if (isFolderMount(m) && m.root !== rec.root) {
      await updateShare(disk, rec.scope, (r) => ({ ...r, root: m.root }));
      any = true;
    }
  }
  if (any) sharesChanged();
}
