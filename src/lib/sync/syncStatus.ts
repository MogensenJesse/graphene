import { pathKey } from "../vault/vaultList";
import type { SyncReport } from "./types";

/** What the app shows of a vault's sync, and who is told when it changes. */
export interface SyncStatus {
  state: "idle" | "syncing" | "error";
  /** When the last sync finished well (ms since 1970), or null. */
  at: number | null;
  /** The sentence for the person when `state` is "error"; beside "idle" what was left out, beside "syncing" how far a long sync is. */
  message: string | null;
  /** With "error": the account that is signed in has no copy of this vault, so only starting again syncs it. */
  gone?: boolean;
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

export const notifyStatus = () => {
  for (const listener of statusListeners) listener();
};

export const clearStatus = (vault: string) =>
  void statuses.delete(pathKey(vault));

export function setStatus(vault: string, next: SyncStatus) {
  statuses.set(pathKey(vault), next);
  notifyStatus();
}

// How each share did at its last run, by the share's id: the share's own dialog says so (the vault's status has the first failure)
const shareStatuses = new Map<string, SyncStatus>();

export const getShareStatus = (scope: string): SyncStatus =>
  shareStatuses.get(scope) ?? IDLE;

export function setShareStatus(scope: string, next: SyncStatus | null) {
  if (next) shareStatuses.set(scope, next);
  else shareStatuses.delete(scope);
  notifyStatus();
}

type Applied = (vault: string, report: SyncReport) => void;
const appliedListeners = new Set<Applied>();

export const notifyApplied = (vault: string, report: SyncReport) => {
  for (const listener of appliedListeners) listener(vault, report);
};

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
export const sharesChanged = () => {
  for (const listener of sharesListeners) listener();
};
