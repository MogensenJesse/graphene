import { useEffect, useRef, useSyncExternalStore } from "react";
import { onAppFocus } from "../lib/appFocus";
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
  remoteVaults,
  scopeHere,
  startSyncing,
} from "../lib/sync/service";
import { setStatus } from "../lib/sync/syncStatus";
import { parseJson } from "../lib/utils";
import { pathKey } from "../lib/vault/vaultList";
import { useLatest, useStable } from "./useLatest";
import type { Vaults } from "./useVaults";

const TOLD_KEY = "graphene.autoSyncTold";
// The plan of a free account is asked again when the window comes back, but not more often than this
const FREE_AGAIN_MS = 10 * 60_000;

const deps: AutoSyncDeps = {
  tier: async () => (await accountInfo()).tier,
  remotes: remoteVaults,
  // A folder that is about to download a vault has no sync state until its first sync: it counts as syncing
  scopeOf: async (path) => (await scopeHere(path)) ?? downloadScope(path),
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
 * before), unless the person switched it off (`syncOff`). Runs once the list is read, on sign-in, whenever the list changes, and when
 * the network or the window comes back (the last try may have been offline, or the plan may have been upgraded meanwhile); the work is in `autoStartSync`. A vault that stays unsynced because the account has one of the same name is told to the person once.
 */
export function useAutoSync(vaults: Vaults) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const userId = session?.userId ?? null;
  const latest = useLatest(vaults);
  const tried = useRef(new Set<string>());
  const free = useRef(false);
  const freeAt = useRef(0);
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
        if (out.free) {
          free.current = true;
          freeAt.current = Date.now();
        }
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

  // A vault that was renamed on another device takes its new name when the app starts and at a sign-in
  const { ready, takeAccountNames } = vaults;
  useEffect(() => {
    if (ready && userId) void takeAccountNames();
  }, [ready, userId, takeAccountNames]);

  // Costs no call when no vault is waiting (`autoStartSync`)
  useEffect(() => {
    const retry = () => {
      if (!latest.current.ready || !getSession()) return;
      if (free.current && Date.now() - freeAt.current < FREE_AGAIN_MS) return;
      free.current = false;
      void run();
    };
    window.addEventListener("online", retry);
    const stop = onAppFocus(retry);
    return () => {
      window.removeEventListener("online", retry);
      stop();
    };
  }, [latest, run]);
}
