import { useEffect, useRef, useSyncExternalStore } from "react";
import { readPref, writePref } from "../lib/prefs";
import { reportNotice } from "../lib/reportError";
import { accountInfo, getSession, subscribeSession } from "../lib/sync/account";
import {
  type AutoSyncDeps,
  autoStartSync,
  sameNameNotice,
} from "../lib/sync/autoSync";
import {
  downloadScope,
  pairedScope,
  remoteVaults,
  startSyncing,
} from "../lib/sync/service";
import { setStatus } from "../lib/sync/syncStatus";
import { parseJson } from "../lib/utils";
import { pathKey } from "../lib/vault/vaultList";
import { useLatest, useStable } from "./useLatest";
import type { Vaults } from "./useVaults";

const TOLD_KEY = "graphene.autoSyncTold";

const deps: AutoSyncDeps = {
  tier: async () => (await accountInfo()).tier,
  remotes: remoteVaults,
  // A folder that is about to download a vault has no sync state until its first sync: it counts as syncing
  scopeOf: async (path) => (await pairedScope(path)) ?? downloadScope(path),
  start: startSyncing,
};

const told = (): Set<string> => {
  const saved = parseJson(readPref(TOLD_KEY));
  return new Set(
    Array.isArray(saved)
      ? saved.filter((v): v is string => typeof v === "string")
      : [],
  );
};

/**
 * Sync is on by default: a device signed in to a paid account starts syncing each vault that is waiting (a new one, one that was there
 * before), unless the person switched it off (`syncOff`). Runs once the list is read, on sign-in and whenever the list changes; the work
 * is in `autoStartSync`. A vault that stays unsynced because the account has one of the same name is told to the person once.
 */
export function useAutoSync(vaults: Vaults) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const userId = session?.userId ?? null;
  const latest = useLatest(vaults);
  const tried = useRef(new Set<string>());
  const free = useRef(false);
  const busy = useRef(false);
  const again = useRef(false);

  const run = useStable(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        const { vaults: list, isMissing } = latest.current;
        const out = await autoStartSync(
          list,
          (v) => isMissing(v.path),
          tried.current,
          deps,
        );
        if (out.free) free.current = true;
        for (const { vault, message } of out.failed)
          setStatus(vault.path, { state: "error", at: null, message });
        const before = told();
        const fresh = out.sameName.filter((v) => !before.has(pathKey(v.path)));
        if (fresh.length > 0) {
          reportNotice(sameNameNotice(fresh.map((v) => v.name)));
          writePref(
            TOLD_KEY,
            JSON.stringify([...before, ...fresh.map((v) => pathKey(v.path))]),
          );
        }
      } while (again.current && !free.current);
    } catch (err) {
      console.error("[autoSync]", err);
    } finally {
      busy.current = false;
    }
  });

  // Another account is a new start: its plan and its vaults are not the last one's
  // biome-ignore lint/correctness/useExhaustiveDependencies: userId is the trigger
  useEffect(() => {
    free.current = false;
    tried.current.clear();
  }, [userId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed list of vaults is the trigger
  useEffect(() => {
    if (!vaults.ready || !userId || free.current) return;
    void run();
  }, [vaults.ready, vaults.vaults, userId, run]);
}
