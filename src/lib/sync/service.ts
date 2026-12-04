// src/lib/sync/service.ts
// What the app does with the engine: run a sync of one vault (never two at once for the same vault), say how it went in a sentence, turn
// syncing on for a vault (a new vault on the server) or off, and list the vaults on the server that a new device can download.
import { nanoid } from "nanoid";
import { pathKey } from "../vaultList";
import { VaultMissingError } from "../vaultRoot";
import { api, getSession, leave } from "./account";
import { SyncIncomplete, syncVault } from "./engine";
import { ApiError, type ScopeInfo } from "./neonApi";
import { AuthError } from "./neonAuth";
import { logSync } from "./syncLog";
import type { Remote, SyncProgress, SyncReport, SyncState } from "./types";
import { clearSyncState, vaultIoTauri } from "./vaultIoTauri";
import { createVaultStore, loadSyncState, VaultLooksWiped } from "./vaultStore";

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

type Applied = (vault: string, report: SyncReport) => void;
const appliedListeners = new Set<Applied>();

/** Called after a sync that wrote notes or tasks into the vault: the open screen has to read them. */
export const onApplied = (listener: Applied) => {
  appliedListeners.add(listener);
  return () => void appliedListeners.delete(listener);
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

/** The sentence for a failure; what the person can do is in it. */
export function explain(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.needsPaidTier)
      return "Sync is a paid feature, and this account is on the free plan.";
    if (err.overQuota)
      return "Your synced notes are over the storage limit, so nothing new was sent. Nothing is lost here: delete what you no longer need and it syncs again.";
    if (err.tooBusy)
      return "A lot of changes were sent in a short time, so syncing is paused for a minute. It goes on by itself.";
    if (err.status === 403)
      return "This account no longer has access to this synced vault.";
    return `The sync service refused: ${err.message}`;
  }
  if (err instanceof AuthError || err instanceof VaultLooksWiped)
    return err.message;
  if (err instanceof SyncIncomplete) return `${err.message}.`;
  if (err instanceof VaultMissingError)
    return "The vault's folder is not there, so nothing was synced.";
  console.error("[sync]", err);
  return "Could not reach the sync service. Your notes stay as they are here and sync when it is back.";
}

/** What goes into the diagnostics for a failure: the kind and the server's code, never its message (that can hold a path). */
export function failureCode(err: unknown): string {
  if (err instanceof ApiError)
    return `the server refused (HTTP ${err.status}${err.code ? `, ${err.code}` : ""})`;
  if (err instanceof AuthError) return "sign-in problem";
  if (err instanceof VaultLooksWiped) return "the vault looks wiped";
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

async function once(vault: string, quick: boolean): Promise<SyncReport | null> {
  const io = vaultIoTauri(vault);
  let state: SyncState | null;
  try {
    state = await loadSyncState(io);
    const wanted = expected.get(pathKey(vault));
    if (!state && wanted) {
      expected.delete(pathKey(vault));
      state = fresh(wanted);
      await io.writeState(JSON.stringify(state));
    }
  } catch (err) {
    setStatus(vault, {
      ...getStatus(vault),
      state: "error",
      message: explain(err),
    });
    return null;
  }
  if (!state) {
    statuses.delete(pathKey(vault));
    return null;
  }
  const before = getStatus(vault);
  if (!getSession()) {
    setStatus(vault, {
      ...before,
      state: "error",
      message: "You are signed out. Sign in under Account to keep syncing.",
    });
    logSync(state.scope, "error signed out");
    return null;
  }
  // No message while it runs: the one of the last sync (a left-out picture) comes back with the next result, and a long sync puts its progress here
  setStatus(vault, { ...before, state: "syncing", message: null });
  try {
    const remote = api().remote(state.scope);
    const report = await syncVault(
      {
        remote,
        local: createVaultStore(vault, io, state),
        newId: nanoid,
        progress: (p) =>
          setStatus(vault, {
            ...before,
            state: "syncing",
            message: progressText(p),
          }),
      },
      state,
      { quick },
    );
    // The note about left-out pictures stays through syncs that do nothing (the one that sent the note is followed by one that
    // finds nothing to send), and goes with the next sync that does something
    const quiet =
      report.pulled + report.pushed + report.merged + report.copies === 0;
    setStatus(vault, {
      state: "idle",
      at: Date.now(),
      message:
        report.skippedImages > 0
          ? tooBigImages(report.skippedImages)
          : quiet && before.state === "idle"
            ? before.message
            : null,
    });
    if (!quiet)
      logSync(
        state.scope,
        `pulled ${report.pulled}, pushed ${report.pushed}, merged ${report.merged}, copies ${report.copies}${report.skippedImages > 0 ? `, pictures left out ${report.skippedImages}` : ""}`,
      );
    if (report.pulled + report.merged + report.copies > 0)
      for (const listener of appliedListeners) listener(vault, report);
    if (!quick) collectUnused(state.scope, remote);
    return report;
  } catch (err) {
    setStatus(vault, { ...before, state: "error", message: explain(err) });
    logSync(state.scope, `error: ${failureCode(err)}`);
    return null;
  }
}

const running = new Map<string, Promise<SyncReport | null>>();
const again = new Set<string>();

/**
 * Syncs one vault, if it is one that syncs and this device is signed in. A call while one runs does not start a second: it asks for
 * one more pass when the running one ends, so a change made during a sync is not left until the next trigger. `quick` is the poll of
 * a window left open: with nothing changed here and nothing new on the server it costs one `head` call (see `syncVault`).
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
 * Deletes the account and every synced copy on the server, then forgets it here: each of `vaults` stops syncing (its notes stay) and this
 * device signs out. The server goes first: when it refuses, nothing here has changed. The other devices find out at their next sync.
 */
export async function deleteAccount(vaults: string[]) {
  await api().deleteAccount();
  await Promise.all(vaults.map(stopSyncing));
  await leave();
}

/** The vaults of this account on the server (shared folders come later). */
export async function remoteVaults(): Promise<ScopeInfo[]> {
  return (await api().listScopes()).filter((s) => s.kind === "vault");
}
