// src/lib/sync/diagnostics.ts
// "Copy diagnostics" (Settings, Account, plan 05 C4): a few lines of plain text the person can paste into a message when something is
// missing or wrong. What is in it: the app's version and platform, the account's id, plan and storage, each vault that syncs here (the
// server's vault id and how many things it tracks, never a name, a path or a note) and the last syncs with their result. The email
// address is not in it: the account id is what finds the account on the server.
import { getVersion } from "@tauri-apps/api/app";
import { accountInfo, getSession } from "./account";
import { getStatus } from "./service";
import { recentSyncs, type SyncLogEntry } from "./syncLog";
import { vaultIoTauri } from "./vaultIoTauri";
import { loadSyncState } from "./vaultStore";

export interface DiagnosticsInput {
  app: string;
  /** The webview's user agent: the system and the webview's version. */
  platform: string;
  now: number;
  account: {
    userId: string;
    tier: string;
    usedBytes: number;
    quotaBytes: number;
  } | null;
  vaults: {
    scope: string;
    tracked: number;
    state: string;
    lastOkAt: number | null;
  }[];
  recent: SyncLogEntry[];
}

const iso = (ms: number) => new Date(ms).toISOString();

export function diagnosticsText(i: DiagnosticsInput): string {
  const lines = [
    "Graphene diagnostics",
    `App: ${i.app}`,
    `Platform: ${i.platform}`,
    `Time: ${iso(i.now)}`,
    i.account
      ? `Account: ${i.account.userId}, ${i.account.tier} plan, ${i.account.usedBytes} of ${i.account.quotaBytes} bytes`
      : "Account: signed out",
    `Vaults syncing here: ${i.vaults.length}`,
    ...i.vaults.map(
      (v) =>
        `- ${v.scope}: ${v.tracked} items, ${v.state}, last good sync ${v.lastOkAt ? iso(v.lastOkAt) : "none yet"}`,
    ),
    `Last ${i.recent.length} syncs since the app started (newest first):`,
    ...i.recent.map(
      (e) =>
        `${iso(e.at)} ${e.scope} ${e.outcome}${e.repeats > 1 ? ` (x${e.repeats})` : ""}`,
    ),
  ];
  return lines.join("\n");
}

/** Reads what the text needs from this device (`vaults` are the paths of the vaults of this device) and the server (the account). */
export async function buildDiagnostics(vaults: string[]): Promise<string> {
  const session = getSession();
  let account: DiagnosticsInput["account"] = null;
  if (session) {
    account = {
      userId: session.userId,
      tier: "unknown",
      usedBytes: 0,
      quotaBytes: 0,
    };
    try {
      const info = await accountInfo();
      account = {
        userId: session.userId,
        tier: info.tier,
        usedBytes: info.usedBytes,
        quotaBytes: info.quotaBytes,
      };
    } catch {
      // offline: the rest is still worth having
    }
  }
  const synced: DiagnosticsInput["vaults"] = [];
  for (const path of vaults) {
    const state = await loadSyncState(vaultIoTauri(path)).catch(() => null);
    if (!state) continue;
    const status = getStatus(path);
    synced.push({
      scope: state.scope,
      tracked: Object.keys(state.docs).length,
      state: status.state,
      lastOkAt: status.at,
    });
  }
  return diagnosticsText({
    app: await getVersion().catch(() => "unknown"),
    platform: navigator.userAgent,
    now: Date.now(),
    account,
    vaults: synced,
    recent: recentSyncs(),
  });
}
