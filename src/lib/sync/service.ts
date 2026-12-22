// What the app does with the engine: run a sync of one vault (never two at once for the same vault) and say how it went in a sentence,
// turn syncing on for a vault (a new vault on the server) or off, and list the vaults on the server that a new device can download.
// Managing the shares of a vault (a folder or a task list whose notes sync to a scope of their own, partition.ts) is in shareService.ts.
//
// A run of a vault is one sync per scope, one after the other: the person's own scope first, over the vault without its shared parts, then
// each share, over only its folder or list. A share that the server says the person is not in any more (PT410), or whose owner's plan
// ended (PT411), is not an error: the device lets go of it, and its folder or list is the person's own, with the next run.
import { nanoid } from "nanoid";
import { pathKey, type VaultEntry } from "../vault/vaultList";
import { api, choseSignOut, getSession, leave } from "./account";
import { noReport, syncVault } from "./engine";
import { ApiError, type ScopeInfo } from "./neonApi";
import {
  isFolderMount,
  type Mount,
  moveMounts,
  personalIo,
  seedListState,
  shareFolderIo,
  shareListIo,
  shareNoteIo,
} from "./partition";
import {
  isFolderShare,
  isNoteShare,
  loadShares,
  mountOfShare,
  type ShareRecord,
  stateFileOf,
  turnDown,
  updateShare,
} from "./shares";
import { logSync } from "./syncLog";
import {
  explain,
  explainShare,
  failureCode,
  letGoNotice,
  progressText,
  tooBigImages,
} from "./syncMessages";
import {
  clearStatus,
  getShareStatus,
  getStatus,
  notifyApplied,
  notifyStatus,
  setShareStatus,
  setStatus,
  sharesChanged,
} from "./syncStatus";
import type { Remote, SyncProgress, SyncReport, SyncState } from "./types";
import { clearSyncState, shareDiskTauri, vaultIoTauri } from "./vaultIoTauri";
import { createVaultStore, loadSyncState } from "./vaultStore";

// Folders chosen to download a server vault into, before the vault is on the list: the first sync of the folder makes its state
const expected = new Map<string, string>();

/** `vault` is a new, empty folder that is about to be added as a vault: its first sync downloads the server's vault `scope`. */
export function expectDownload(vault: string, scope: string) {
  expected.set(pathKey(vault), scope);
}

/** The server vault a folder is waiting to download (it has no sync state until its first sync), else null. */
export const downloadScope = (vault: string): string | null =>
  expected.get(pathKey(vault)) ?? null;

export const fresh = (scope: string): SyncState => ({
  scope,
  cursor: 0,
  docs: {},
});

// The server removes pictures no note uses any more (migration 007) when asked, and refuses to look more than once in 12 hours
// per vault; this is the same limit here so a busy vault does not ask after every sync. Kept in memory: a restart asks once more.
const COLLECT_EVERY_MS = 12 * 3_600_000;
const collectedAt = new Map<string, number>();

/** After a full sync: asks the server to collect unused pictures. The answer does not matter to the sync, and a failure waits for the next time. */
function collectUnused(scope: string, remote: Pick<Remote, "collectBlobs">) {
  if (Date.now() - (collectedAt.get(scope) ?? 0) < COLLECT_EVERY_MS) return;
  collectedAt.set(scope, Date.now());
  remote.collectBlobs().catch(() => {});
}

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

/** Syncing was switched off while a run was going (`stopSyncing`). It ends the run, and is no failure. */
class SyncStopped extends Error {}

/** One run of a vault: whether it was stopped, and what it is doing on the disk right now (a stop waits for that). */
interface Ticket {
  stopped: boolean;
  busy: Set<Promise<unknown>>;
}

const checkStop = (ticket: Ticket) => {
  if (ticket.stopped) throw new SyncStopped();
};

/** The same disk side, but once the run is stopped every call of it is refused, so nothing is written after `stopSyncing`. */
function stoppable<T extends object>(target: T, ticket: Ticket): T {
  return new Proxy(target, {
    get(t, key) {
      const value = Reflect.get(t, key);
      if (typeof value === "object" && value !== null)
        return stoppable(value, ticket); // `tasks`
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        checkStop(ticket);
        const job = Promise.resolve(value.apply(t, args));
        ticket.busy.add(job);
        try {
          return await job;
        } finally {
          ticket.busy.delete(job);
        }
      };
    },
  });
}

/** What the scopes of one run of a vault have in common. */
interface Run {
  vault: string;
  quick: boolean;
  ticket: Ticket;
  io: ReturnType<typeof vaultIoTauri>;
  disk: ReturnType<typeof shareDiskTauri>;
  progress: (p: SyncProgress) => void;
  /** The first failure of a run is what the vault's status says; each share's own status has its own. `gone`: see `SyncStatus` */
  fail: (message: string, gone?: boolean) => void;
}

/** The person's own scope: the vault without its shared parts. When it failed (`run.fail` has said why) the report is what was done before. */
async function syncOwn(
  run: Run,
  state: SyncState,
  shares: ShareRecord[],
): Promise<SyncReport> {
  const { vault, quick, io, disk, progress } = run;
  const mine = noReport();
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
    await syncVault(
      {
        remote,
        local: createVaultStore(vault, view, state),
        newId: nanoid,
        progress,
      },
      state,
      { quick, report: mine },
    );
    if (!isQuiet(mine)) logSync(state.scope, describe(mine));
    if (!quick) collectUnused(state.scope, remote);
  } catch (err) {
    if (err instanceof SyncStopped) throw err;
    run.fail(explain(err), err instanceof ApiError && err.status === 403);
    logSync(state.scope, `error: ${failureCode(err)}`);
  } finally {
    // Also after a stop: the directory has moved, and the share is where it is now
    for (const scope of moved) {
      const rec = shares.find((r) => r.scope === scope);
      if (rec)
        await updateShare(disk, scope, (r) => ({ ...r, root: rec.root })).catch(
          () => {},
        );
    }
  }
  return mine;
}

interface ShareResult {
  /** What was done, also when it failed after that */
  report: SyncReport;
  /** The server says the person is not in the share any more, or it was closed: the device let go of it, and this tells them */
  letGo?: string;
}

/** One share, over only its folder, list or note. `all` is every share of the vault (a shared note is not in a shared folder's scope). */
async function syncShare(
  run: Run,
  rec: ShareRecord,
  user: string,
  all: readonly ShareRecord[],
): Promise<ShareResult> {
  const { vault, quick, io, disk, progress } = run;
  const mine = noReport();
  if (rec.user !== user) {
    // Another account is signed in here: this share is not theirs to sync, and not theirs to let go of
    setShareStatus(rec.scope, {
      state: "error",
      at: null,
      message: `"${rec.name}" was set up here by another account, so it is not synced while this one is signed in.`,
    });
    return { report: mine };
  }
  const before = getShareStatus(rec.scope);
  setShareStatus(rec.scope, { ...before, state: "syncing", message: null });
  try {
    const stateFile = stateFileOf(stoppable(disk, run.ticket), rec.scope);
    const notes = () =>
      new Set(all.filter(isNoteShare).map((r) => r.note as string));
    const view = isFolderShare(rec)
      ? shareFolderIo(io, () => rec.root ?? "", stateFile, nanoid, notes)
      : isNoteShare(rec)
        ? shareNoteIo(io, rec.note, () => rec.place ?? null, stateFile)
        : shareListIo(io, vault, rec.list ?? "", stateFile);
    if (rec.list !== undefined) seedListState(rec.state, rec.list);
    await syncVault(
      {
        remote: api().remote(rec.scope),
        local: createVaultStore(vault, view, rec.state),
        newId: nanoid,
        progress,
      },
      rec.state,
      { quick, report: mine },
    );
    if (!isQuiet(mine)) logSync(rec.scope, describe(mine));
    setShareStatus(rec.scope, {
      state: "idle",
      at: Date.now(),
      message: null,
    });
    // The note of a note share was deleted for good, by anyone: the share has nothing left and ends (the owner ends it on the server
    // too, and a member's device does not set it up again by itself while it is still there)
    if (isNoteShare(rec) && rec.state.docs[rec.note]?.hash === "") {
      try {
        if (rec.role === "owner") await api().stopSharing(rec.scope);
        else await turnDown(disk, rec.scope);
        await disk.remove(rec.scope);
        setShareStatus(rec.scope, null);
        sharesChanged();
      } catch {
        // not now (offline, or the server said no): the next run looks again
      }
    }
    return { report: mine };
  } catch (err) {
    if (err instanceof SyncStopped) {
      setShareStatus(rec.scope, before);
      throw err;
    }
    if (err instanceof ApiError && (err.notInShare || err.shareClosed)) {
      // Not an error: the device lets go of the share. Its folder or list is the person's own from the next run on.
      await disk.remove(rec.scope);
      setShareStatus(rec.scope, null);
      const letGo = letGoNotice(rec, err.shareClosed);
      carried.set(pathKey(vault), letGo);
      logSync(rec.scope, `let go: ${failureCode(err)}`);
      again.add(pathKey(vault));
      sharesChanged();
      return { report: mine, letGo };
    }
    const message = explainShare(rec, err);
    run.fail(message);
    setShareStatus(rec.scope, { state: "error", at: null, message });
    logSync(rec.scope, `error: ${failureCode(err)}`);
    return { report: mine };
  }
}

async function once(
  vault: string,
  quick: boolean,
  ticket: Ticket,
): Promise<SyncReport | null> {
  const io = stoppable(vaultIoTauri(vault), ticket);
  const disk = shareDiskTauri(vault);
  let state: SyncState | null;
  let shares: ShareRecord[];
  try {
    state = await loadSyncState(io);
    const wanted = expected.get(pathKey(vault));
    if (!state && wanted) {
      state = fresh(wanted);
      await io.writeState(JSON.stringify(state));
      expected.delete(pathKey(vault)); // only now: until the state is there, this is all that says the vault syncs
    }
    shares = await loadShares(disk);
    checkStop(ticket);
  } catch (err) {
    if (err instanceof SyncStopped) throw err;
    setStatus(vault, {
      ...getStatus(vault),
      state: "error",
      message: explain(err),
    });
    return null;
  }
  if (!state && shares.length === 0) {
    clearStatus(vault);
    return null;
  }
  const before = getStatus(vault);
  const user = getSession()?.userId;
  if (!user && choseSignOut()) {
    // The person's own choice: nothing to warn about (the vault's card says it is signed out)
    setStatus(vault, { state: "idle", at: before.at, message: null });
    return null;
  }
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
  const progress = (p: SyncProgress) => {
    checkStop(ticket);
    setStatus(vault, { ...before, state: "syncing", message: progressText(p) });
  };

  let report = noReport();
  let failure: string | null = null;
  let copyGone = false;
  let notice = carried.get(pathKey(vault)) ?? null;
  carried.delete(pathKey(vault));
  const run: Run = {
    vault,
    quick,
    ticket,
    io,
    disk,
    progress,
    fail: (message, gone = false) => {
      failure ??= message;
      copyGone ||= gone;
    },
  };

  if (state) report = plus(report, await syncOwn(run, state, shares));
  for (const rec of shares) {
    const result = await syncShare(run, rec, user, shares);
    report = plus(report, result.report);
    notice = result.letGo ?? notice;
  }
  checkStop(ticket);

  // Also when a part failed: what did arrive is on the disk, and the open screen has to read it
  if (report.pulled + report.merged + report.copies > 0)
    notifyApplied(vault, report);
  if (failure !== null) {
    setStatus(vault, {
      state: "error",
      at: before.at,
      message: failure,
      ...(copyGone ? { gone: true } : {}),
    });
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
  return report;
}

const running = new Map<
  string,
  { ticket: Ticket; done: Promise<SyncReport | null> }
>();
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
    return active.done;
  }
  const ticket: Ticket = { stopped: false, busy: new Set() };
  const done = (async () => {
    let last: SyncReport | null = null;
    let first = quick;
    try {
      do {
        again.delete(key);
        last = await once(vault, first, ticket);
        first = false; // the pass that was asked for during this one is a full one
      } while (again.has(key) && last !== null);
    } catch (err) {
      if (!(err instanceof SyncStopped)) throw err;
      last = null;
      notifyApplied(vault, noReport()); // it may have written before it was stopped
    } finally {
      // After a stop another run may be going already
      if (running.get(key)?.ticket === ticket) running.delete(key);
    }
    return last;
  })();
  running.set(key, { ticket, done });
  return done;
}

/** The server's id for this vault when it syncs here, else null. Rejects when its sync state cannot be read. */
export const scopeHere = async (vault: string): Promise<string | null> =>
  (await loadSyncState(vaultIoTauri(vault)))?.scope ?? null;

/** `scopeHere` for a screen that only shows it: a state that cannot be read is null too. */
export const pairedScope = (vault: string): Promise<string | null> =>
  scopeHere(vault).catch(() => null);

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

/**
 * Pairs a vault that has notes with a vault of the account, and syncs it at once: that sync merges the two. A note that is in both and the
 * same is one note; when both changed the same words this device keeps its text and the account's becomes a "(conflict copy)"; every
 * other note, folder and task goes to the side that lacks it. Nothing is deleted. Does nothing for a vault that syncs already.
 */
export async function joinVault(vault: string, scope: string) {
  const io = vaultIoTauri(vault);
  if (await loadSyncState(io)) return;
  // One call the server answers only for a paid account (PT402) that is in this vault (PT403): nothing is written here for a refusal
  await api().remote(scope).head();
  await io.writeState(JSON.stringify(fresh(scope)));
  void syncVaultNow(vault);
}

/**
 * Stops syncing this vault on this device. The notes stay here and on the server. A sync that is running ends too, before the state goes:
 * it would write it again.
 */
export async function stopSyncing(vault: string) {
  const key = pathKey(vault);
  const active = running.get(key);
  if (active) {
    active.ticket.stopped = true;
    running.delete(key);
    again.delete(key);
    await Promise.allSettled(active.ticket.busy);
  }
  expected.delete(key);
  await clearSyncState(vault);
  clearStatus(vault);
  notifyStatus();
}

/** Deletes this vault's copy on the server, with its history and pictures, then stops syncing it here. The notes stay on every device. */
export async function deleteSyncedCopy(vault: string, scope: string) {
  await deleteAccountVault(scope);
  await stopSyncing(vault);
}

/** Deletes a vault of the account, on this device or not. One that is gone already (deleted on another device) is fine. */
export async function deleteAccountVault(scope: string) {
  try {
    await api().deleteVault(scope);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 403)) throw err;
  }
}

/** `deleteSyncedCopy` for a vault that may have a copy on the account, or be waiting to download one. Rejects when the account refuses or cannot be reached: nothing has changed then. */
export async function deleteFromAccount(vault: string) {
  const scope = (await scopeHere(vault)) ?? downloadScope(vault);
  if (scope) await deleteSyncedCopy(vault, scope);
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

async function forgetShares(vault: string) {
  const disk = shareDiskTauri(vault);
  for (const scope of await disk.list()) {
    await disk.remove(scope);
    setShareStatus(scope, null);
  }
  sharesChanged();
}

/** Gives this vault's copy on the account the same name, for the other devices. False when it does not sync, so there is none. */
export async function renameOnAccount(
  vault: string,
  name: string,
): Promise<boolean> {
  const scope = await scopeHere(vault);
  if (!scope) return false;
  await api().renameVault(scope, name);
  return true;
}

/** What the vaults that sync here are called on the account now; `was` is the name this device last saw there, when it asked. */
export async function accountNames(
  vaults: readonly VaultEntry[],
): Promise<{ path: string; name: string; was?: string }[]> {
  if (!getSession()) return [];
  const scopes = await Promise.all(vaults.map((v) => pairedScope(v.path)));
  if (scopes.every((s) => s === null)) return [];
  const names = new Map((await remoteVaults()).map((s) => [s.id, s.name]));
  return vaults.flatMap((v, i) => {
    const name = names.get(scopes[i] ?? "");
    return name === undefined
      ? []
      : [{ path: v.path, name, was: v.accountName }];
  });
}

/** The vaults of this account on the server. */
export async function remoteVaults(): Promise<ScopeInfo[]> {
  return (await api().listScopes()).filter((s) => s.kind === "vault");
}
