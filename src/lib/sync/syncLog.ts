// src/lib/sync/syncLog.ts
// The last syncs of this run of the app, newest first, for "Copy diagnostics" (plan 05, C4): when, which server vault, how it ended.
// A sync that finds nothing is not written (a window left open polls every few minutes and would push everything else out), and the
// same failure again and again is one line with a count. No note text, titles or paths: a server vault id and a result.

export interface SyncLogEntry {
  /** When it finished, or for a repeated failure the last time it happened (ms since 1970). */
  at: number;
  /** The server's id of the vault. */
  scope: string;
  /** "pulled 2, pushed 1, merged 0, copies 0" or "error ..." */
  outcome: string;
  repeats: number;
}

export const SYNC_LOG_LIMIT = 20;

const entries: SyncLogEntry[] = [];

export function logSync(scope: string, outcome: string, at = Date.now()) {
  const last = entries[0];
  if (
    last &&
    last.scope === scope &&
    last.outcome === outcome &&
    outcome.startsWith("error")
  ) {
    last.at = at;
    last.repeats++;
    return;
  }
  entries.unshift({ at, scope, outcome, repeats: 1 });
  entries.length = Math.min(entries.length, SYNC_LOG_LIMIT);
}

export const recentSyncs = (): SyncLogEntry[] => entries.map((e) => ({ ...e }));

/** For the tests. */
export const clearSyncLog = () => {
  entries.length = 0;
};
