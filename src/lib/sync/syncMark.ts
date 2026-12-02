// src/lib/sync/syncMark.ts
// What the sync mark in the sidebar header says for a vault's status (SyncStatus, service.ts), and the time as the Vaults row writes it.
import type { SyncStatus } from "./service";

export interface SyncMarkInfo {
  state: "idle" | "syncing" | "error";
  /** The tooltip and the accessible name: the whole sentence, so nothing is said by colour alone. */
  label: string;
}

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Null when there is nothing to show: a vault that does not sync (no status) or one that has not been asked yet. */
export function syncMark(
  status: SyncStatus,
  time: (at: number) => string = clock,
): SyncMarkInfo | null {
  if (status.state === "syncing")
    return { state: "syncing", label: status.message ?? "Syncing…" };
  if (status.state === "error")
    return { state: "error", label: status.message ?? "Syncing stopped." };
  if (status.at === null) return null;
  return {
    state: "idle",
    label: `Synced at ${time(status.at)}.${status.message ? ` ${status.message}` : ""}`,
  };
}
